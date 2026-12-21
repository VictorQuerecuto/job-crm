import { join } from "node:path";
import { and, asc, desc, eq, ne, notInArray, sql } from "drizzle-orm";
import { atsClients } from "./ats";
import type { Db } from "./db/client";
import { applications, companies, jobs, settings, statusChanges, type Company } from "./db/schema";
import { passesLooseFilter } from "./loose-filter";
import { buildTailoringPrompt, isResumeFileFor } from "./tailoring";
import type { Ports, TailoringRequest, TailoringResult } from "./ports";
import { APPLICATION_STATUSES, canTransition, type ApplicationStatus } from "./status";

/** v1 is single-user; every user-owned row is written with this id. */
export const DEFAULT_USER_ID = "local";

export interface SeedCompany {
  name: string;
  /** ATS name as it appears in the seed dataset; non-supported platforms are skipped. */
  platform: string;
  slug: string;
}

const STAFFING_AGENCY_BLOCKLIST = "staffingAgencyBlocklist";

const normalizeCompanyName = (name: string) => name.trim().toLowerCase();

export interface FeedJob {
  id: number;
  companyId: number;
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

/** Thrown when a status change isn't allowed by the status machine (see ./status). */
export class InvalidTransitionError extends Error {
  constructor(
    readonly from: ApplicationStatus,
    readonly to: ApplicationStatus,
  ) {
    super(`Can't move an Application from ${from} to ${to}`);
    this.name = "InvalidTransitionError";
  }
}

/** An Application as shown on a board card. */
export interface ApplicationSummary {
  id: number;
  jobId: number;
  status: ApplicationStatus;
  company: string;
  title: string;
  location: string;
  url: string;
  /** The Job's posting state; a closed Job shows a closed badge on its Application. */
  jobState: "open" | "closed";
  updatedAt: Date;
}

export interface StatusHistoryEntry {
  from: ApplicationStatus | null;
  to: ApplicationStatus;
  at: Date;
}

export interface ApplicationDetail extends ApplicationSummary {
  /** Every StatusChange, oldest first. The first entry (from null) is the save. */
  history: StatusHistoryEntry[];
  /** The tailored resume PDF, once a tailoring run (or the manual bridge) has linked one. */
  resumePdfPath: string | null;
  /** Posting requirements the tailored resume couldn't truthfully cover. */
  gaps: string[];
  /** Why the last tailoring run failed, or null. While set, the manual bridge is offered. */
  tailoringError: string | null;
}

export interface TailoringStarted {
  /** The Application, now in Tailoring. */
  application: ApplicationSummary;
  /** Settles once the provider has finished and the Application is back in Saved. Never rejects. */
  finished: Promise<ApplicationDetail>;
}

export interface BoardColumn {
  status: ApplicationStatus;
  applications: ApplicationSummary[];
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
  /** Folder the tailor-resume skill saves PDFs to; the manual bridge watches it. */
  resumesDir?: string;
}

export interface ResumeLinkResult {
  /** Path of the PDF that was linked, or null if no new matching PDF was found. */
  linked: string | null;
  application: ApplicationDetail;
}

export const DEFAULT_INACTIVE_AFTER_FAILURES = 7;

const feedColumns = {
  id: jobs.id,
  companyId: companies.id,
  company: companies.name,
  ats: companies.ats,
  title: jobs.title,
  location: jobs.location,
  remote: jobs.remote,
  url: jobs.url,
  postedAt: jobs.postedAt,
  firstSeenAt: jobs.firstSeenAt,
};

const applicationColumns = {
  id: applications.id,
  jobId: applications.jobId,
  status: applications.status,
  company: companies.name,
  title: jobs.title,
  location: jobs.location,
  url: jobs.url,
  jobState: jobs.state,
  updatedAt: applications.updatedAt,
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
  resumesDir = "Resumes",
}: CrmDeps) {
  function readSetting<T>(key: string, fallback: T): T {
    const row = db
      .select({ value: settings.value })
      .from(settings)
      .where(and(eq(settings.userId, userId), eq(settings.key, key)))
      .get();
    return row ? (JSON.parse(row.value) as T) : fallback;
  }

  function writeSetting(key: string, value: unknown): void {
    const json = JSON.stringify(value);
    db.insert(settings)
      .values({ userId, key, value: json })
      .onConflictDoUpdate({ target: [settings.userId, settings.key], set: { value: json } })
      .run();
  }

  function staffingAgencyBlocklist(): string[] {
    return readSetting<string[]>(STAFFING_AGENCY_BLOCKLIST, []);
  }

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

  function applicationSummaries() {
    return db
      .select(applicationColumns)
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(companies, eq(jobs.companyId, companies.id));
  }

  function findApplication(id: number): ApplicationSummary | null {
    return applicationSummaries().where(and(eq(applications.userId, userId), eq(applications.id, id))).get() ?? null;
  }

  function moveStatus(applicationId: number, from: ApplicationStatus, to: ApplicationStatus, set: Partial<typeof applications.$inferInsert> = {}) {
    const now = ports.clock.now();
    db.transaction((tx) => {
      tx.update(applications).set({ ...set, status: to, updatedAt: now }).where(eq(applications.id, applicationId)).run();
      tx.insert(statusChanges).values({ userId, applicationId, from, to, at: now }).run();
    });
  }

  function tailoringRequest(applicationId: number): TailoringRequest {
    return db
      .select({ company: companies.name, title: jobs.title, url: jobs.url, description: jobs.description })
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(eq(applications.id, applicationId))
      .get()!;
  }

  async function getApplication(id: number): Promise<ApplicationDetail | null> {
    const summary = findApplication(id);
    if (!summary) return null;
    const history = db
      .select({ from: statusChanges.from, to: statusChanges.to, at: statusChanges.at })
      .from(statusChanges)
      .where(eq(statusChanges.applicationId, id))
      .orderBy(asc(statusChanges.at), asc(statusChanges.id))
      .all();
    const tailoring = db
      .select({
        resumePdfPath: applications.resumePdfPath,
        gaps: applications.tailoringGaps,
        tailoringError: applications.tailoringError,
      })
      .from(applications)
      .where(eq(applications.id, id))
      .get()!;
    return {
      ...summary,
      history,
      resumePdfPath: tailoring.resumePdfPath,
      gaps: tailoring.gaps ? (JSON.parse(tailoring.gaps) as string[]) : [],
      tailoringError: tailoring.tailoringError,
    };
  }

  async function finishTailoring(applicationId: number, run: Promise<TailoringResult>): Promise<ApplicationDetail> {
    let result: TailoringResult;
    try {
      result = await run;
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    moveStatus(
      applicationId,
      "Tailoring",
      "Saved",
      result.ok
        ? { resumePdfPath: result.pdfPath, tailoringGaps: JSON.stringify(result.gaps), tailoringError: null }
        : { tailoringError: result.error || "Tailoring failed" },
    );
    return (await getApplication(applicationId))!;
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
     * Companies named on the staffing-agency blocklist are skipped.
     * Open Jobs a successful fetch no longer lists are closed; failed fetches close nothing,
     * and a board failing `inactiveAfterFailures` times in a row is marked inactive.
     */
    async sync(): Promise<SyncReport> {
      const agencies = new Set(staffingAgencyBlocklist().map(normalizeCompanyName));
      const targets = db
        .select()
        .from(companies)
        .where(and(eq(companies.userId, userId), eq(companies.active, true), eq(companies.blocked, false)))
        .all()
        .filter((c) => atsClients[c.ats] && !agencies.has(normalizeCompanyName(c.name)));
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

    /**
     * Saves a Job: creates its Application in Saved (logging the first StatusChange)
     * and marks the Job saved. Saving an already-saved Job returns its existing Application.
     */
    async saveJob(jobId: number): Promise<ApplicationSummary> {
      const job = db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.id, jobId))).get();
      if (!job) throw new Error(`Job ${jobId} not found`);
      const now = ports.clock.now();
      const id = db.transaction((tx) => {
        const existing = tx.select({ id: applications.id }).from(applications).where(eq(applications.jobId, jobId)).get();
        if (existing) return existing.id;
        const created = tx
          .insert(applications)
          .values({ userId, jobId, status: "Saved", createdAt: now, updatedAt: now })
          .returning({ id: applications.id })
          .get();
        tx.insert(statusChanges).values({ userId, applicationId: created.id, from: null, to: "Saved", at: now }).run();
        tx.update(jobs).set({ triage: "saved" }).where(eq(jobs.id, jobId)).run();
        return created.id;
      });
      return findApplication(id)!;
    },

    /**
     * Moves an Application to `to` and logs the StatusChange at the Clock time.
     * Throws InvalidTransitionError if the status machine forbids the move.
     */
    async changeStatus(applicationId: number, to: ApplicationStatus): Promise<ApplicationSummary> {
      const current = findApplication(applicationId);
      if (!current) throw new Error(`Application ${applicationId} not found`);
      if (!canTransition(current.status, to)) throw new InvalidTransitionError(current.status, to);
      const now = ports.clock.now();
      db.transaction((tx) => {
        tx.update(applications).set({ status: to, updatedAt: now }).where(eq(applications.id, applicationId)).run();
        tx.insert(statusChanges).values({ userId, applicationId, from: current.status, to, at: now }).run();
      });
      return findApplication(applicationId)!;
    },

    /** One Application with its status history, or null if it isn't this user's. */
    getApplication,

    /** Manual bridge: the prompt to paste into Claude Code when a tailoring run fails. */
    async manualTailoringPrompt(applicationId: number): Promise<string> {
      if (!findApplication(applicationId)) throw new Error(`Application ${applicationId} not found`);
      return buildTailoringPrompt(tailoringRequest(applicationId), { resumesDir });
    },

    /**
     * Manual bridge: looks in the Resumes folder for a PDF named for this
     * Application's Company that was written since tailoring last started (or
     * since the save), and links the newest one. Called repeatedly while the
     * bridge is open, so finding nothing is a normal outcome.
     */
    async linkResumeFromFolder(applicationId: number): Promise<ResumeLinkResult> {
      const application = await getApplication(applicationId);
      if (!application) throw new Error(`Application ${applicationId} not found`);
      const since = [...application.history].reverse().find((h) => h.to === "Tailoring")?.at ?? application.history[0].at;
      let files: string[];
      try {
        files = await ports.fs.list(resumesDir);
      } catch {
        return { linked: null, application };
      }
      const candidates = await Promise.all(
        files
          .filter((f) => isResumeFileFor(f, application.company))
          .map(async (f) => {
            const path = join(resumesDir, f);
            return { path, modifiedAt: await ports.fs.modifiedAt(path) };
          }),
      );
      const newest = candidates
        .filter((c) => c.modifiedAt >= since)
        .sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime())[0];
      if (!newest) return { linked: null, application };
      db.update(applications)
        .set({ resumePdfPath: newest.path, tailoringGaps: null, tailoringError: null, updatedAt: ports.clock.now() })
        .where(eq(applications.id, applicationId))
        .run();
      return { linked: newest.path, application: (await getApplication(applicationId))! };
    },

    /**
     * Tailor: moves a Saved Application to Tailoring and runs the TailoringProvider
     * in the background on the stored job description. Success links the PDF and
     * gaps; failure records the error (offering the manual bridge). Either way the
     * Application returns to Saved, so tailoring can be re-run.
     * Throws InvalidTransitionError unless the Application is in Saved.
     */
    async startTailoring(applicationId: number): Promise<TailoringStarted> {
      const current = findApplication(applicationId);
      if (!current) throw new Error(`Application ${applicationId} not found`);
      if (current.status !== "Saved") throw new InvalidTransitionError(current.status, "Tailoring");
      moveStatus(applicationId, "Saved", "Tailoring", { tailoringError: null });
      const run = Promise.resolve().then(() => ports.tailoring.tailor(tailoringRequest(applicationId)));
      return { application: findApplication(applicationId)!, finished: finishTailoring(applicationId, run) };
    },

    /** Applications grouped into one column per status, in status-machine order; most recently changed first. */
    async listBoard(): Promise<BoardColumn[]> {
      const rows = applicationSummaries()
        .where(eq(applications.userId, userId))
        .orderBy(desc(applications.updatedAt), desc(applications.id))
        .all();
      return APPLICATION_STATUSES.map((status) => ({
        status,
        applications: rows.filter((r) => r.status === status),
      }));
    },

    /** Hides a Job from the Feed for good; re-syncs never resurface it. */
    async dismissJob(id: number): Promise<void> {
      db.update(jobs)
        .set({ triage: "dismissed" })
        .where(and(eq(jobs.userId, userId), eq(jobs.id, id)))
        .run();
    },

    /** Hides every Job from this Company and stops polling its board. */
    async blockCompany(companyId: number): Promise<void> {
      db.update(companies)
        .set({ blocked: true })
        .where(and(eq(companies.userId, userId), eq(companies.id, companyId)))
        .run();
    },

    /** Company names treated as staffing agencies; sync skips them. */
    async getStaffingAgencyBlocklist(): Promise<string[]> {
      return staffingAgencyBlocklist();
    },

    async setStaffingAgencyBlocklist(names: string[]): Promise<void> {
      const cleaned = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
      writeSetting(STAFFING_AGENCY_BLOCKLIST, cleaned);
    },

    /** Open Jobs for the Feed, newest first. */
    async listFeed(): Promise<FeedJob[]> {
      return db
        .select(feedColumns)
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(
          and(
            eq(jobs.userId, userId),
            eq(jobs.state, "open"),
            ne(jobs.triage, "dismissed"),
            eq(companies.blocked, false),
          ),
        )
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
