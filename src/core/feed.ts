import { and, asc, count, desc, eq, gt, gte, inArray, isNull, not, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/sqlite-core";
import type { CoreContext } from "./context";
import { applications, companies, feedVisits, jobs, savedViews, type Company } from "./db/schema";
import {
  cleanKeywords,
  type FeedFilters,
  type FeedQuery,
  feedFiltersFromQuery,
  feedQueryFromSearchParams,
  matchesFeedLocations,
} from "./feed-filters";
import type { Fit } from "./fit";
import type { Settings } from "./settings";
import { loadLooseFilterConfig } from "./loose-filter";
import { sanitizeDescription } from "./sanitize-html";
import type { ApplicationStatus } from "./status";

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
  /** How many Jobs matching `filters`, on any page, are new since the previous visit. */
  newCount: number;
  /** Which slice of the matching Jobs `jobs` is. */
  paging: FeedPaging;
}

/** One page of the Feed: `from`–`to` (1-based, inclusive) of `total` matching Jobs; both 0 when none match. */
export interface FeedPaging {
  page: number;
  pageCount: number;
  total: number;
  from: number;
  to: number;
}

/** The Feed shows this many Jobs per page. */
export const FEED_PAGE_SIZE = 50;

export interface JobDetail extends Omit<FeedJob, "isNew" | "postedDaysAgo"> {
  /** Sanitized HTML: formatting and safe links only. */
  description: string;
  lastSeenAt: Date;
  state: "open" | "closed";
  /** The Application saving this Job created, or null if it hasn't been saved. */
  application: { id: number; status: ApplicationStatus } | null;
}

const DAY_MS = 86_400_000;

/** A Feed row before it becomes a card. */
type FeedRow = Omit<FeedJob, "isNew" | "postedDaysAgo">;

/** The Jobs matching one Feed request, read only as far as each question needs. */
interface MatchingJobs {
  count(): number;
  /** Full rows in Feed order: all of them, or one slice. */
  rows(slice?: { offset: number; limit: number }): FeedRow[];
  /** How many were first seen strictly after `at` ("new since last visit"). */
  countFirstSeenAfter(at: Date): number;
}

/** One Feed read: the filters, judged against one instant of the Clock. */
interface FeedRequest {
  filters: FeedFilters;
  now: Date;
  /** Narrows to Jobs first seen strictly after this instant ("new since last visit"). */
  firstSeenAfter?: Date;
}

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

/** All the location filters (and the new count) need: they run in memory over these, never over full rows. */
const locationColumns = { id: jobs.id, location: jobs.location, remote: jobs.remote, firstSeenAt: jobs.firstSeenAt };

/**
 * Feed order: best fit first, then newest; unscored and undated Jobs last. NULLS LAST is spelled out
 * because Postgres sorts nulls first on DESC (SQLite's default already matches, so its index still
 * serves the order). The id makes the order total, so pages never overlap or skip a Job.
 */
const feedOrder = [sql`${jobs.fitScore} desc nulls last`, sql`${jobs.postedAt} desc nulls last`, desc(jobs.id)];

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
  function feedWhere({ filters, now, firstSeenAfter }: FeedRequest): SQL {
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
    if (firstSeenAfter) conditions.push(gt(jobs.firstSeenAt, firstSeenAfter));
    return and(...conditions)!;
  }

  /** Jobs joined to their Company: every Feed read starts here. */
  const fromJobs = <T extends SelectedFields>(columns: T) =>
    db.select(columns).from(jobs).innerJoin(companies, eq(jobs.companyId, companies.id));

  /**
   * The Jobs passing every filter, in Feed order, as narrow rows: just what the location filters
   * and the new count need.
   */
  function locationMatches(request: FeedRequest) {
    const extraUsLocations = loadLooseFilterConfig(settings).extraLocations;
    return fromJobs(locationColumns)
      .where(feedWhere(request))
      .orderBy(...feedOrder)
      .all()
      .filter((job) => matchesFeedLocations(job, request.filters.locations, extraUsLocations));
  }

  /** Full Feed rows for exactly these Jobs, in the given order. */
  function feedRowsById(ids: number[]): FeedRow[] {
    const byId = new Map<number, FeedRow>();
    for (let i = 0; i < ids.length; i += ID_BATCH) {
      const rows = fromJobs(feedColumns)
        .where(and(eq(jobs.userId, userId), inArray(jobs.id, ids.slice(i, i + ID_BATCH))))
        .all();
      for (const row of rows) byId.set(row.id, row);
    }
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  /**
   * The Jobs matching the request. Location filters run in memory, so with any set the matches are
   * found once, over narrow rows, and everything else is answered from them; otherwise the database
   * applies every filter on its own. Either way only the Jobs asked for are read in full.
   */
  function matchingJobs(request: FeedRequest): MatchingJobs {
    if (request.filters.locations?.length) {
      const matches = locationMatches(request);
      return {
        count: () => matches.length,
        rows: (slice) => feedRowsById((slice ? matches.slice(slice.offset, slice.offset + slice.limit) : matches).map((m) => m.id)),
        countFirstSeenAfter: (at) => matches.filter((m) => m.firstSeenAt > at).length,
      };
    }
    const countWhere = (where: SQL) => fromJobs({ n: count() }).where(where).get()!.n;
    return {
      count: () => countWhere(feedWhere(request)),
      rows: (slice) => {
        const query = fromJobs(feedColumns)
          .where(feedWhere(request))
          .orderBy(...feedOrder);
        return (slice ? query.limit(slice.limit).offset(slice.offset) : query).all();
      },
      countFirstSeenAfter: (at) => countWhere(feedWhere({ ...request, firstSeenAfter: at })),
    };
  }

  /**
   * One page of the Jobs matching the request, in Feed order, and how many match in all.
   * A page past the end shows the last page.
   */
  function feedRowsPage(matching: MatchingJobs, requestedPage: number) {
    const total = matching.count();
    const pageCount = Math.max(1, Math.ceil(total / FEED_PAGE_SIZE));
    const page = Math.min(Math.max(1, requestedPage), pageCount);
    const offset = (page - 1) * FEED_PAGE_SIZE;
    const rows = matching.rows({ offset, limit: FEED_PAGE_SIZE });
    const paging: FeedPaging = { page, pageCount, total, from: rows.length ? offset + 1 : 0, to: offset + rows.length };
    return { rows, paging };
  }

  const lastFeedVisit = () =>
    db.select({ at: feedVisits.lastVisitAt }).from(feedVisits).where(eq(feedVisits.userId, userId)).get()?.at;

  /** Feed rows as cards: "new" judged against `lastVisit`, posted days by `now`. */
  function toFeedJobs(rows: FeedRow[], now: Date, lastVisit: Date | undefined): FeedJob[] {
    return rows.map((job) => ({
      ...job,
      isNew: !lastVisit || job.firstSeenAt > lastVisit,
      postedDaysAgo: job.postedAt ? Math.max(0, Math.floor((now.getTime() - job.postedAt.getTime()) / DAY_MS)) : null,
    }));
  }

  /** Open, untriaged Jobs from unblocked Companies matching `filters`, best fit first, then newest. */
  function feedJobs(filters: FeedFilters): FeedJob[] {
    const now = ports.clock.now();
    return toFeedJobs(matchingJobs({ filters, now }).rows(), now, lastFeedVisit());
  }

  /** How many Jobs the Feed shows for `filters`, without loading them. */
  const countFeedJobs = (filters: FeedFilters): number => matchingJobs({ filters, now: ports.clock.now() }).count();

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
       * in the URL query), rescores if the profile changed, lists the URL's `page` of
       * matching Jobs (FEED_PAGE_SIZE a page) with "new" judged against the previous visit, counts
       * new Jobs across every page, then records this visit if page 1 was asked for.
       */
      async openFeed(urlQuery: FeedQuery | URLSearchParams = {}): Promise<FeedPage> {
        const query = urlQuery instanceof URLSearchParams ? feedQueryFromSearchParams(urlQuery) : urlQuery;
        const viewId = Number(first(query.view));
        const pageParam = Number.parseInt(first(query.page) ?? "", 10);
        const requestedPage = Number.isFinite(pageParam) ? pageParam : 1;
        const view = Number.isInteger(viewId) && viewId > 0 ? getView(viewId) : null;
        const filters = view?.filters ?? feedFiltersFromQuery(query);
        await fit.refreshFitScores();
        const now = ports.clock.now();
        const lastVisit = lastFeedVisit();
        const matching = matchingJobs({ filters, now });
        const { rows, paging } = feedRowsPage(matching, requestedPage);
        const jobs = toFeedJobs(rows, now, lastVisit);
        // New across every page, not just this one: never visited means all are new.
        const newCount = lastVisit ? matching.countFirstSeenAfter(lastVisit) : paging.total;
        // Only asking for page 1 counts as a visit, so paging on doesn't clear "new" on Jobs not yet seen
        // (nor does a later page that falls back to page 1 because the list shrank).
        if (requestedPage === 1) recordFeedVisit();
        return { filters, view, views: listViews(), jobs, newCount, paging };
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
        const row = fromJobs({
          ...feedColumns,
          description: jobs.description,
          lastSeenAt: jobs.lastSeenAt,
          state: jobs.state,
          applicationId: applications.id,
          applicationStatus: applications.status,
        })
          .leftJoin(applications, eq(applications.jobId, jobs.id))
          .where(and(eq(jobs.userId, userId), eq(jobs.id, id)))
          .get();
        if (!row) return null;
        const { applicationId, applicationStatus, ...job } = row;
        return {
          ...job,
          description: sanitizeDescription(job.description),
          application: applicationId != null && applicationStatus != null ? { id: applicationId, status: applicationStatus } : null,
        };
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
