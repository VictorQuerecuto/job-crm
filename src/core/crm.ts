import { and, asc, desc, eq } from "drizzle-orm";
import { atsClients } from "./ats";
import type { Db } from "./db/client";
import { companies, feedVisits, jobs, savedViews, type Company } from "./db/schema";
import { type FeedFilters, matchesFeedFilters } from "./feed-filters";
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
  /** First seen after the user's last Feed visit (or the Feed was never visited). */
  isNew: boolean;
}

export interface SavedView {
  id: number;
  name: string;
  filters: FeedFilters;
}

export interface JobDetail extends Omit<FeedJob, "isNew"> {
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

export interface CrmDeps {
  db: Db;
  ports: Ports;
  userId?: string;
  /** Max boards fetched at once. */
  concurrency?: number;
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
};

const SEEDABLE_ATS = ["greenhouse", "lever", "ashby"] as const;

/**
 * The CRM core. All behaviour lives here; the Next.js UI and the scripts are
 * thin callers. Outside systems are reached only through the injected ports.
 */
export function createCrm({ db, ports, userId = DEFAULT_USER_ID, concurrency = 4 }: CrmDeps) {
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

  const toSavedView = (row: { id: number; name: string; filters: string }): SavedView => ({
    id: row.id,
    name: row.name,
    filters: JSON.parse(row.filters) as FeedFilters,
  });
  const viewColumns = { id: savedViews.id, name: savedViews.name, filters: savedViews.filters };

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
      return { boards };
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

    /** Open Jobs for the Feed matching `filters`, newest first. */
    async listFeed(filters: FeedFilters = {}): Promise<FeedJob[]> {
      const rows = db
        .select(feedColumns)
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(and(eq(jobs.userId, userId), eq(jobs.state, "open")))
        .orderBy(desc(jobs.postedAt), desc(jobs.id))
        .all();
      const now = ports.clock.now();
      const lastVisit = db
        .select({ at: feedVisits.lastVisitAt })
        .from(feedVisits)
        .where(eq(feedVisits.userId, userId))
        .get()?.at;
      return rows
        .filter((job) => matchesFeedFilters(job, filters, now))
        .map((job) => ({ ...job, isNew: !lastVisit || job.firstSeenAt > lastVisit }));
    },

    /** Records a Feed visit now; Jobs first seen up to now stop being marked new. */
    async recordFeedVisit(): Promise<void> {
      const now = ports.clock.now();
      db.insert(feedVisits)
        .values({ userId, lastVisitAt: now })
        .onConflictDoUpdate({ target: feedVisits.userId, set: { lastVisitAt: now } })
        .run();
    },

    /** Saves `filters` as a named SavedView; saving under an existing name replaces its filters. */
    async saveView(name: string, filters: FeedFilters): Promise<SavedView> {
      const json = JSON.stringify(filters);
      const row = db
        .insert(savedViews)
        .values({ userId, name: name.trim(), filters: json, createdAt: ports.clock.now() })
        .onConflictDoUpdate({ target: [savedViews.userId, savedViews.name], set: { filters: json } })
        .returning(viewColumns)
        .get();
      return toSavedView(row);
    },

    /** This user's SavedViews, by name. */
    async listViews(): Promise<SavedView[]> {
      return db
        .select(viewColumns)
        .from(savedViews)
        .where(eq(savedViews.userId, userId))
        .orderBy(asc(savedViews.name))
        .all()
        .map(toSavedView);
    },

    async getView(id: number): Promise<SavedView | null> {
      const row = db
        .select(viewColumns)
        .from(savedViews)
        .where(and(eq(savedViews.userId, userId), eq(savedViews.id, id)))
        .get();
      return row ? toSavedView(row) : null;
    },

    async deleteView(id: number): Promise<void> {
      db.delete(savedViews).where(and(eq(savedViews.userId, userId), eq(savedViews.id, id))).run();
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
