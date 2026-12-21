import { and, asc, desc, eq, notInArray } from "drizzle-orm";
import type { CoreContext } from "./context";
import { companies, feedVisits, jobs, savedViews, type Company } from "./db/schema";
import {
  type FeedFilters,
  type FeedQuery,
  feedFiltersFromQuery,
  feedFiltersFromSearchParams,
  matchesFeedFilters,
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

const viewColumns = { id: savedViews.id, name: savedViews.name, filters: savedViews.filters };

const toSavedView = (row: { id: number; name: string; filters: string }): SavedView => ({
  id: row.id,
  name: row.name,
  filters: JSON.parse(row.filters) as FeedFilters,
});

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** The Feed: open Jobs, triage, SavedViews and "new since last visit". */
export function createFeed(ctx: CoreContext, { fit, settings }: { fit: Fit; settings: Settings }) {
  const { db, ports, userId } = ctx;

  /** Open, untriaged Jobs from unblocked Companies matching `filters`, best fit first, then newest. */
  function feedJobs(filters: FeedFilters): FeedJob[] {
    const rows = db
      .select(feedColumns)
      .from(jobs)
      .innerJoin(companies, eq(jobs.companyId, companies.id))
      .where(
        and(
          eq(jobs.userId, userId),
          eq(jobs.state, "open"),
          // Saved Jobs (imported ones included) live on the board, not in the Feed.
          notInArray(jobs.triage, ["dismissed", "saved"]),
          eq(companies.blocked, false),
        ),
      )
      .orderBy(desc(jobs.fitScore), desc(jobs.postedAt), desc(jobs.id))
      .all();
    const now = ports.clock.now();
    const extraUsLocations = loadLooseFilterConfig(settings).extraLocations;
    const lastVisit = db
      .select({ at: feedVisits.lastVisitAt })
      .from(feedVisits)
      .where(eq(feedVisits.userId, userId))
      .get()?.at;
    return rows
      .filter((job) => matchesFeedFilters(job, filters, now, extraUsLocations))
      .map((job) => ({
        ...job,
        isNew: !lastVisit || job.firstSeenAt > lastVisit,
        postedDaysAgo: job.postedAt ? Math.max(0, Math.floor((now.getTime() - job.postedAt.getTime()) / DAY_MS)) : null,
      }));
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
    feedJobs,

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
