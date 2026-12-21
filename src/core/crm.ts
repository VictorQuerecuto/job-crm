import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import { atsClients } from "./ats";
import type { Db } from "./db/client";
import { companies, jobs, type Company } from "./db/schema";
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
  /** True when this failure pushed the board past the threshold and it was marked inactive. */
  deactivated: boolean;
}

export interface SyncReport {
  boards: BoardSyncResult[];
}

export interface ManualJobInput {
  company: string;
  title: string;
  url: string;
  description: string;
  location?: string;
  remote?: boolean;
}

export interface CrmDeps {
  db: Db;
  ports: Ports;
  userId?: string;
  /** Max boards fetched at once. */
  concurrency?: number;
  /** Consecutive failed fetches after which a board is marked inactive and no longer synced. */
  inactiveAfterFailures?: number;
}

export const DEFAULT_INACTIVE_AFTER_FAILURES = 7;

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
};

const SEEDABLE_ATS = ["greenhouse", "lever", "ashby"] as const;

/**
 * The CRM core. All behaviour lives here; the Next.js UI and the scripts are
 * thin callers. Outside systems are reached only through the injected ports.
 */
export function createCrm({
  db,
  ports,
  userId = DEFAULT_USER_ID,
  concurrency = 4,
  inactiveAfterFailures = DEFAULT_INACTIVE_AFTER_FAILURES,
}: CrmDeps) {
  async function syncCompany(company: Company): Promise<BoardSyncResult> {
    const result = { company: company.name, ats: company.ats, slug: company.slug };
    const client = atsClients[company.ats]!;
    const fetched = await client.fetchBoard(ports.http, company.slug);
    const now = ports.clock.now();
    if (!fetched.ok) {
      const updated = db
        .update(companies)
        .set({
          lastPolledAt: now,
          consecutiveFailures: sql`${companies.consecutiveFailures} + 1`,
          active: sql`${companies.consecutiveFailures} + 1 < ${inactiveAfterFailures}`,
        })
        .where(eq(companies.id, company.id))
        .returning({ active: companies.active })
        .get();
      return { ...result, ok: false, error: fetched.error, stored: 0, deactivated: !updated?.active };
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
      // Anything the board no longer lists has been taken down. Only a successful
      // fetch reaches here, so a failing board never closes Jobs.
      const listed = fetched.jobs.map((j) => j.atsJobId);
      tx.update(jobs)
        .set({ state: "closed" })
        .where(and(eq(jobs.companyId, company.id), eq(jobs.state, "open"), notInArray(jobs.atsJobId, listed)))
        .run();
      tx.update(companies)
        .set({ lastPolledAt: now, lastLiveAt: now, consecutiveFailures: 0 })
        .where(eq(companies.id, company.id))
        .run();
    });
    return { ...result, ok: true, stored: kept.length, deactivated: false };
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

    /**
     * Fetches every active, unblocked board with a known ATS client and upserts passing Jobs.
     * Open Jobs a successful fetch no longer lists are closed; failed fetches close nothing,
     * and a board failing `inactiveAfterFailures` times in a row is marked inactive.
     */
    async sync(): Promise<SyncReport> {
      const targets = db
        .select()
        .from(companies)
        .where(and(eq(companies.userId, userId), eq(companies.active, true), eq(companies.blocked, false)))
        .all()
        .filter((c) => atsClients[c.ats]);
      const boards = await mapWithConcurrency(targets, concurrency, syncCompany);
      return { boards };
    },

    /**
     * "+ Add job": stores a posting from a system the feed doesn't cover (Workday,
     * iCIMS, company sites) under a manual Company. Manual Companies have no ATS
     * client, so sync never fetches them and never marks their Jobs closed.
     * Re-adding the same URL for the same Company updates the Job in place.
     */
    async addManualJob(input: ManualJobInput): Promise<{ id: number }> {
      const name = input.company.trim();
      const url = input.url.trim();
      const title = input.title.trim();
      if (!name || !url || !title || !input.description.trim()) {
        throw new Error("Company, title, URL and description are required");
      }
      const now = ports.clock.now();
      return db.transaction((tx) => {
        const slug = manualSlug(name);
        const company =
          tx
            .insert(companies)
            .values({ userId, ats: "manual", slug, name, source: "manual" })
            .onConflictDoNothing()
            .returning({ id: companies.id })
            .get() ??
          tx
            .select({ id: companies.id })
            .from(companies)
            .where(and(eq(companies.userId, userId), eq(companies.ats, "manual"), eq(companies.slug, slug)))
            .get()!;
        const fields = {
          title,
          location: input.location?.trim() ?? "",
          remote: input.remote ?? false,
          url,
          description: input.description,
          lastSeenAt: now,
        };
        return tx
          .insert(jobs)
          .values({ ...fields, userId, companyId: company.id, atsJobId: url, firstSeenAt: now })
          .onConflictDoUpdate({ target: [jobs.companyId, jobs.atsJobId], set: fields })
          .returning({ id: jobs.id })
          .get();
      });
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

    /** Open Jobs for the Feed, newest first. */
    async listFeed(): Promise<FeedJob[]> {
      return db
        .select(feedColumns)
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(and(eq(jobs.userId, userId), eq(jobs.state, "open")))
        .orderBy(desc(jobs.postedAt), desc(jobs.id))
        .all();
    },
  };
}

export type Crm = ReturnType<typeof createCrm>;

/** Manual Companies are keyed by a normalised name so "Bigcorp" and "bigcorp " share one. */
function manualSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || name.toLowerCase();
}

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
