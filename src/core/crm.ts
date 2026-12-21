import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { atsClients } from "./ats";
import type { Db } from "./db/client";
import { companies, jobs, settings, type Company } from "./db/schema";
import { combineKeywords, fitScore, profileKeywords, type Keyword } from "./fit-score";
import { passesLooseFilter } from "./loose-filter";
import type { Ports } from "./ports";

/** v1 is single-user; every user-owned row is written with this id. */
export const DEFAULT_USER_ID = "local";

export interface SeedCompany {
  name: string;
  /** ATS name as it appears in the seed dataset; non-supported platforms are skipped. */
  platform: string;
  slug: string;
}

export interface FeedJob {
  id: number;
  company: string;
  ats: Company["ats"];
  title: string;
  location: string;
  remote: boolean;
  url: string;
  postedAt: Date | null;
  firstSeenAt: Date;
  /** 0–100 overlap with the master profile and keyword list; null until first scored. */
  fitScore: number | null;
}

export interface JobDetail extends FeedJob {
  description: string;
  lastSeenAt: Date;
  state: "open" | "closed";
}

export interface BoardSyncResult {
  company: string;
  ats: Company["ats"];
  slug: string;
  ok: boolean;
  error?: string;
  /** Jobs fetched that passed the loose filter and were upserted. */
  stored: number;
}

export interface SyncReport {
  boards: BoardSyncResult[];
}

/** Fit-score settings. */
export interface FitSettings {
  /** Master profile file; null means the default (the tailor-resume skill's master-profile.md). */
  profilePath: string | null;
  /** Extra keywords on top of those taken from the profile. */
  keywords: string[];
}

/** The master profile as shown on the Profile page. */
export type Profile =
  | { ok: true; path: string; markdown: string; keywords: Keyword[] }
  | { ok: false; path: string; error: string };

const DEFAULT_FIT_SETTINGS: FitSettings = { profilePath: null, keywords: [] };

export interface CrmDeps {
  db: Db;
  ports: Ports;
  userId?: string;
  /** Max boards fetched at once. */
  concurrency?: number;
  /** Master profile used when Settings doesn't name one. */
  defaultProfilePath: string;
}

const feedColumns = {
  id: jobs.id,
  company: companies.name,
  ats: companies.ats,
  title: jobs.title,
  location: jobs.location,
  remote: jobs.remote,
  url: jobs.url,
  postedAt: jobs.postedAt,
  firstSeenAt: jobs.firstSeenAt,
  fitScore: jobs.fitScore,
};

const SEEDABLE_ATS = ["greenhouse", "lever", "ashby"] as const;

/**
 * The CRM core. All behaviour lives here; the Next.js UI and the scripts are
 * thin callers. Outside systems are reached only through the injected ports.
 */
export function createCrm({ db, ports, userId = DEFAULT_USER_ID, concurrency = 4, defaultProfilePath }: CrmDeps) {
  function readSetting(key: string): string | null {
    const row = db
      .select({ value: settings.value })
      .from(settings)
      .where(and(eq(settings.userId, userId), eq(settings.key, key)))
      .get();
    return row?.value ?? null;
  }

  function writeSetting(key: string, value: string): void {
    db.insert(settings)
      .values({ userId, key, value })
      .onConflictDoUpdate({ target: [settings.userId, settings.key], set: { value } })
      .run();
  }

  function loadFitSettings(): FitSettings {
    const value = readSetting("fit");
    return value ? { ...DEFAULT_FIT_SETTINGS, ...(JSON.parse(value) as Partial<FitSettings>) } : DEFAULT_FIT_SETTINGS;
  }

  /** What the current scores were computed from, so a changed profile file can be detected. */
  async function fitInputs() {
    const fit = loadFitSettings();
    const profile = await readProfile(fit);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([profilePath(fit), profile, fit.keywords]))
      .digest("hex");
    return { fit, profile, fingerprint };
  }

  function profilePath(fit: FitSettings): string {
    return fit.profilePath ?? defaultProfilePath;
  }

  /** The master profile text, or null when the file can't be read. */
  async function readProfile(fit: FitSettings): Promise<string | null> {
    try {
      return await ports.fs.readText(profilePath(fit));
    } catch {
      return null;
    }
  }

  /** Recomputes the fit score of every one of this user's Jobs. */
  async function rescoreAll(): Promise<void> {
    const { fit, profile, fingerprint } = await fitInputs();
    const keywords = combineKeywords(profile ? profileKeywords(profile) : [], fit.keywords);
    const rows = db
      .select({ id: jobs.id, title: jobs.title, description: jobs.description })
      .from(jobs)
      .where(eq(jobs.userId, userId))
      .all();
    db.transaction((tx) => {
      for (const row of rows) {
        tx.update(jobs).set({ fitScore: fitScore(keywords, row) }).where(eq(jobs.id, row.id)).run();
      }
    });
    writeSetting("fit.scoredWith", fingerprint);
  }

  async function syncCompany(company: Company): Promise<BoardSyncResult> {
    const result = { company: company.name, ats: company.ats, slug: company.slug };
    const client = atsClients[company.ats]!;
    const fetched = await client.fetchBoard(ports.http, company.slug);
    const now = ports.clock.now();
    if (!fetched.ok) {
      db.update(companies).set({ lastPolledAt: now }).where(eq(companies.id, company.id)).run();
      return { ...result, ok: false, error: fetched.error, stored: 0 };
    }
    const kept = fetched.jobs.filter(passesLooseFilter);
    db.transaction((tx) => {
      for (const job of kept) {
        const fields = {
          title: job.title,
          location: job.location,
          remote: job.remote,
          url: job.url,
          description: job.description,
          postedAt: job.postedAt,
          lastSeenAt: now,
          state: "open" as const,
        };
        tx.insert(jobs)
          .values({ ...fields, userId, companyId: company.id, atsJobId: job.atsJobId, firstSeenAt: now })
          .onConflictDoUpdate({ target: [jobs.companyId, jobs.atsJobId], set: fields })
          .run();
      }
      tx.update(companies)
        .set({ lastPolledAt: now, lastLiveAt: now })
        .where(eq(companies.id, company.id))
        .run();
    });
    return { ...result, ok: true, stored: kept.length };
  }

  return {
    /** Inserts seed Companies; already-known (ats, slug) pairs are left untouched. */
    async seedCompanies(rows: SeedCompany[]): Promise<{ inserted: number }> {
      const values = rows
        .filter((r): r is SeedCompany & { platform: (typeof SEEDABLE_ATS)[number] } =>
          (SEEDABLE_ATS as readonly string[]).includes(r.platform),
        )
        .map((r) => ({ userId, ats: r.platform, slug: r.slug, name: r.name, source: "seed" as const }));
      if (values.length === 0) return { inserted: 0 };
      const inserted = db.insert(companies).values(values).onConflictDoNothing().returning({ id: companies.id }).all();
      return { inserted: inserted.length };
    },

    /** Fetches every active, unblocked board with a known ATS client and upserts passing Jobs. */
    async sync(): Promise<SyncReport> {
      const targets = db
        .select()
        .from(companies)
        .where(and(eq(companies.userId, userId), eq(companies.active, true), eq(companies.blocked, false)))
        .all()
        .filter((c) => atsClients[c.ats]);
      const boards = await mapWithConcurrency(targets, concurrency, syncCompany);
      await rescoreAll();
      return { boards };
    },

    async getFitSettings(): Promise<FitSettings> {
      return loadFitSettings();
    },

    /** Saves fit-score settings and recomputes every Job's fit score. */
    async updateFitSettings(changes: Partial<FitSettings>): Promise<FitSettings> {
      const current = loadFitSettings();
      const next: FitSettings = {
        profilePath: changes.profilePath !== undefined ? changes.profilePath?.trim() || null : current.profilePath,
        keywords: changes.keywords
          ? [...new Set(changes.keywords.map((k) => k.trim()).filter(Boolean))]
          : current.keywords,
      };
      writeSetting("fit", JSON.stringify(next));
      await rescoreAll();
      return next;
    },

    /** The master profile, read-only, with the weighted keywords the fit score takes from it. */
    async getProfile(): Promise<Profile> {
      const fit = loadFitSettings();
      const path = profilePath(fit);
      const markdown = await readProfile(fit);
      if (markdown === null) return { ok: false, path, error: `Couldn't read the master profile at ${path}.` };
      return { ok: true, path, markdown, keywords: profileKeywords(markdown) };
    },

    /** Recomputes fit scores if the profile file (or settings) changed since they were last computed. */
    async refreshFitScores(): Promise<{ rescored: boolean }> {
      const { fingerprint } = await fitInputs();
      if (fingerprint === readSetting("fit.scoredWith")) return { rescored: false };
      await rescoreAll();
      return { rescored: true };
    },

    /** One Job with its full saved description, or null if it isn't this user's. */
    async getJob(id: number): Promise<JobDetail | null> {
      const row = db
        .select({
          ...feedColumns,
          description: jobs.description,
          lastSeenAt: jobs.lastSeenAt,
          state: jobs.state,
        })
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(and(eq(jobs.userId, userId), eq(jobs.id, id)))
        .get();
      return row ?? null;
    },

    /** Open Jobs for the Feed, best fit first, then newest. */
    async listFeed(): Promise<FeedJob[]> {
      return db
        .select(feedColumns)
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(and(eq(jobs.userId, userId), eq(jobs.state, "open")))
        .orderBy(desc(jobs.fitScore), desc(jobs.postedAt), desc(jobs.id))
        .all();
    },
  };
}

export type Crm = ReturnType<typeof createCrm>;

async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
