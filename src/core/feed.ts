import { and, asc, count, desc, eq, gte, inArray, isNull, not, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { CoreContext } from "./context";
import { companies, feedVisits, jobs, savedViews, type Company } from "./db/schema";
import {
  cleanKeywords,
  type FeedFilters,
  type FeedQuery,
  feedFiltersFromQuery,
  feedFiltersFromSearchParams,
  matchesFeedLocations,
} from "./feed-filters";
import type { Fit } from "./fit";
import type { Settings } from "./settings";
import { loadLooseFilterConfig } from "./loose-filter";
import { sanitizeDescription } from "./sanitize-html";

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
  /** 0–100 overlap with the master profile and keyword list; null until first scored. */
  fitScore: number | null;
  /** First seen after the user's last Feed visit (or the Feed was never visited). */
  isNew: boolean;
  /** Whole days since posting, by the Clock; null when the ATS gave no posted date. */
  postedDaysAgo: number | null;
}

export interface SavedView {
  id: number;
  name: string;
  filters: FeedFilters;
}

/** Everything the Feed page shows, from one openFeed() call. */
export interface FeedPage {
  /** The filters in effect: the selected SavedView's, else those read from the URL. */
  filters: FeedFilters;
  view: SavedView | null;
  views: SavedView[];
  jobs: FeedJob[];
  /** How many of `jobs` are new since the previous visit. */
  newCount: number;
}

export interface JobDetail extends Omit<FeedJob, "isNew" | "postedDaysAgo"> {
  /** Sanitized HTML: formatting and safe links only. */
  description: string;
  lastSeenAt: Date;
  state: "open" | "closed";
}

const DAY_MS = 86_400_000;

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
  fitScore: jobs.fitScore,
};

/** All the location filters need: they run in memory over these, never over full rows. */
const locatedColumns = { id: jobs.id, location: jobs.location, remote: jobs.remote };

/** Feed order: best fit first, then newest. The jobs_feed_order index serves it. */
const feedOrder = [desc(jobs.fitScore), desc(jobs.postedAt), desc(jobs.id)];

/** Full rows are loaded by id in batches this size, well under any database's bound-parameter limit. */
const ID_BATCH = 500;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Case-insensitive "title contains", in SQL any database runs (the SQLite connection registers a Unicode-aware lower()). */
const titleContains = (keyword: string) => sql`lower(${jobs.title}) like ${`%${escapeLike(keyword)}%`} escape '\\'`;

const viewColumns = { id: savedViews.id, name: savedViews.name, filters: savedViews.filters };

/** Filters as stored: JSON, so the first-seen instant comes back as an ISO string. */
type StoredFilters = Omit<FeedFilters, "firstSeenSince"> & { firstSeenSince?: string };

function parseFilters(json: string): FeedFilters {
  const { firstSeenSince, ...rest } = JSON.parse(json) as StoredFilters;
  return firstSeenSince ? { ...rest, firstSeenSince: new Date(firstSeenSince) } : rest;
}

const toSavedView = (row: { id: number; name: string; filters: string }): SavedView => ({
  id: row.id,
  name: row.name,
  filters: parseFilters(row.filters),
});

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The Feed: open Jobs, triage, SavedViews and "new since last visit". */
export function createFeed(ctx: CoreContext, { fit, settings }: { fit: Fit; settings: Settings }) {
  const { db, ports, userId } = ctx;

  /**
   * The Feed's base conditions (open, untriaged Jobs from unblocked Companies) plus
   * every filter except location, all evaluated by the database.
   */
  function feedWhere(filters: FeedFilters, now: Date): SQL {
    const conditions: SQL[] = [
      eq(jobs.userId, userId),
      eq(jobs.state, "open"),
      // Saved Jobs (imported ones included) live on the board, not in the Feed.
      notInArray(jobs.triage, ["dismissed", "saved"]),
      eq(companies.blocked, false),
    ];
    const include = cleanKeywords(filters.include);
    if (include.length > 0) conditions.push(or(...include.map(titleContains))!);
    for (const keyword of cleanKeywords(filters.exclude)) conditions.push(not(titleContains(keyword)));
    if (filters.postedWithinDays != null && filters.postedWithinDays > 0) {
      const cutoff = new Date(now.getTime() - filters.postedWithinDays * DAY_MS);
      // Posted date, else first seen: spelled out so each side compares a typed column.
      conditions.push(or(gte(jobs.postedAt, cutoff), and(isNull(jobs.postedAt), gte(jobs.firstSeenAt, cutoff)))!);
    }
    if (filters.minFit != null) conditions.push(gte(jobs.fitScore, filters.minFit));
    if (filters.firstSeenSince) conditions.push(gte(jobs.firstSeenAt, filters.firstSeenSince));
    return and(...conditions)!;
  }

  /** Ids of the Jobs matching `filters`, in Feed order. Reads only the narrow fields the location filters need. */
  function locatedJobIds(filters: FeedFilters, now: Date): number[] {
    const extraUsLocations = loadLooseFilterConfig(settings).extraLocations;
    return db
      .select(locatedColumns)
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(feedWhere(filters, now))
      .orderBy(...feedOrder)
      .all()
      .filter((job) => matchesFeedLocations(job, filters.locations, extraUsLocations))
      .map((job) => job.id);
  }

  /** Full Feed rows for exactly these Jobs, in the given order. */
  function feedRowsById(ids: number[]) {
    const byId = new Map<number, Omit<FeedJob, "isNew" | "postedDaysAgo">>();
    for (let i = 0; i < ids.length; i += ID_BATCH) {
      const rows = db
        .select(feedColumns)
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(and(eq(jobs.userId, userId), inArray(jobs.id, ids.slice(i, i + ID_BATCH))))
        .all();
      for (const row of rows) byId.set(row.id, row);
    }
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  /** Full rows of the Jobs matching `filters`, in Feed order; only matching Jobs are read in full. */
  function feedRows(filters: FeedFilters, now: Date) {
    if (filters.locations?.length) return feedRowsById(locatedJobIds(filters, now));
    return db
      .select(feedColumns)
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(feedWhere(filters, now))
      .orderBy(...feedOrder)
      .all();
  }

  /** Open, untriaged Jobs from unblocked Companies matching `filters`, best fit first, then newest. */
  function feedJobs(filters: FeedFilters): FeedJob[] {
    const now = ports.clock.now();
    const lastVisit = db
      .select({ at: feedVisits.lastVisitAt })
      .from(feedVisits)
      .where(eq(feedVisits.userId, userId))
      .get()?.at;
    return feedRows(filters, now).map((job) => ({
      ...job,
      isNew: !lastVisit || job.firstSeenAt > lastVisit,
      postedDaysAgo: job.postedAt ? Math.max(0, Math.floor((now.getTime() - job.postedAt.getTime()) / DAY_MS)) : null,
    }));
  }

  /** How many Jobs the Feed shows for `filters`, without loading them. */
  function countFeedJobs(filters: FeedFilters): number {
    const now = ports.clock.now();
    if (filters.locations?.length) return locatedJobIds(filters, now).length;
    return db
      .select({ n: count() })
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(feedWhere(filters, now))
      .get()!.n;
  }

  function listViews(): SavedView[] {
    return db
      .select(viewColumns)
      .from(savedViews)
      .where(eq(savedViews.userId, userId))
      .orderBy(asc(savedViews.name))
      .all()
      .map(toSavedView);
  }

  function getView(id: number): SavedView | null {
    const row = db
      .select(viewColumns)
      .from(savedViews)
      .where(and(eq(savedViews.userId, userId), eq(savedViews.id, id)))
      .get();
    return row ? toSavedView(row) : null;
  }

  function recordFeedVisit(): void {
    const now = ports.clock.now();
    db.insert(feedVisits)
      .values({ userId, lastVisitAt: now })
      .onConflictDoUpdate({ target: feedVisits.userId, set: { lastVisitAt: now } })
      .run();
  }

  return {
    countFeedJobs,

    operations: {
      /** Open Jobs for the Feed matching `filters`, best fit first, then newest. */
      async listFeed(filters: FeedFilters = {}): Promise<FeedJob[]> {
        return feedJobs(filters);
      },

      /**
       * Opening the Feed page: picks the filters (the `view` SavedView's, else those
       * in the URL query), rescores if the profile changed, lists matching Jobs with
       * "new" judged against the previous visit, then records this visit.
       */
      async openFeed(query: FeedQuery | URLSearchParams = {}): Promise<FeedPage> {
        const viewId = Number(query instanceof URLSearchParams ? query.get("view") : first(query.view));
        const view = Number.isInteger(viewId) && viewId > 0 ? getView(viewId) : null;
        const filters =
          view?.filters ?? (query instanceof URLSearchParams ? feedFiltersFromSearchParams(query) : feedFiltersFromQuery(query));
        await fit.refreshFitScores();
        const jobs = feedJobs(filters);
        recordFeedVisit();
        return { filters, view, views: listViews(), jobs, newCount: jobs.filter((j) => j.isNew).length };
      },

      /** Records a Feed visit now; Jobs first seen up to now stop being marked new. */
      async recordFeedVisit(): Promise<void> {
        recordFeedVisit();
      },

      /**
       * One Job with its full saved description, or null if it isn't this user's.
       * The description is third-party HTML, returned sanitized and safe to render.
       */
      async getJob(id: number): Promise<JobDetail | null> {
        const row = db
          .select({ ...feedColumns, description: jobs.description, lastSeenAt: jobs.lastSeenAt, state: jobs.state })
          .from(jobs)
          .innerJoin(companies, eq(jobs.companyId, companies.id))
          .where(and(eq(jobs.userId, userId), eq(jobs.id, id)))
          .get();
        return row ? { ...row, description: sanitizeDescription(row.description) } : null;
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
        return listViews();
      },

      async getView(id: number): Promise<SavedView | null> {
        return getView(id);
      },

      async deleteView(id: number): Promise<void> {
        db.delete(savedViews).where(and(eq(savedViews.userId, userId), eq(savedViews.id, id))).run();
      },
    },
  };
}

export type Feed = ReturnType<typeof createFeed>;
