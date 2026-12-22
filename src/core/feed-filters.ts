import { isFloridaLocation, isUsLocation } from "./loose-filter";

/**
 * Feed filters: the hard filters a user applies on top of the stored Jobs.
 * Every field is optional; an empty/absent field doesn't narrow anything.
 */

export const FEED_LOCATIONS = ["remote-us", "orlando", "florida"] as const;
export type FeedLocation = (typeof FEED_LOCATIONS)[number];

export const FEED_LOCATION_LABELS: Record<FeedLocation, string> = {
  "remote-us": "Remote-US",
  orlando: "Orlando",
  florida: "Florida",
};

export interface FeedFilters {
  /** Keep jobs whose title contains any of these (case-insensitive). */
  include?: string[];
  /** Drop jobs whose title contains any of these (case-insensitive). */
  exclude?: string[];
  /** Keep jobs in any of these locations. */
  locations?: FeedLocation[];
  /** Keep jobs posted within this many days of now (first seen, if the ATS gave no posted date). */
  postedWithinDays?: number;
  /** Keep jobs whose fit score is at least this (unscored jobs are dropped). */
  minFit?: number;
  /** Keep jobs first seen at or after this instant (e.g. by one sync). */
  firstSeenSince?: Date;
}

/** The only fields the location filters look at: they run in memory, so Feed reads stay narrow. */
export interface JobLocation {
  location: string;
  remote: boolean;
}

const isRemote = (job: JobLocation) => job.remote || /\bremote\b/i.test(job.location);

/**
 * Manually added Jobs skip the loose filter, so Remote-US checks the location
 * is in the US rather than trusting the remote flag alone.
 */
const LOCATION_MATCHERS: Record<FeedLocation, (job: JobLocation, extraUsLocations: string[]) => boolean> = {
  "remote-us": (job, extra) => isRemote(job) && isUsLocation(job.location, extra),
  orlando: (job) => /\borlando\b/i.test(job.location),
  florida: (job) => isFloridaLocation(job.location),
};

/**
 * True when the Job is in any of `locations` (or `locations` is empty).
 * `extraUsLocations`: the loose-filter Setting's extra location terms, which also count as US here.
 */
export function matchesFeedLocations(job: JobLocation, locations: FeedLocation[] = [], extraUsLocations: string[] = []): boolean {
  return locations.length === 0 || locations.some((l) => LOCATION_MATCHERS[l]?.(job, extraUsLocations));
}

/** Title keywords trimmed, lower-cased and without blanks: what the include/exclude filters match on. */
export function cleanKeywords(keywords: string[] | undefined): string[] {
  return (keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
}

/**
 * Feed filters as URL search params: `q` include, `not` exclude (comma-separated), `loc` (repeated), `days`,
 * `fit` minimum fit score, `since` first-seen instant (ISO). The Feed page also reads `view` (a SavedView id)
 * and `page` (see feedPageQuery).
 */
export type FeedQuery = Record<string, string | string[] | undefined>;

export function feedFiltersFromQuery(query: FeedQuery): FeedFilters {
  const filters: FeedFilters = {};
  const include = splitKeywords(first(query.q));
  if (include.length) filters.include = include;
  const exclude = splitKeywords(first(query.not));
  if (exclude.length) filters.exclude = exclude;
  const locations = all(query.loc).filter((l): l is FeedLocation => (FEED_LOCATIONS as readonly string[]).includes(l));
  if (locations.length) filters.locations = locations;
  const days = Number.parseInt(first(query.days) ?? "", 10);
  if (Number.isFinite(days) && days > 0) filters.postedWithinDays = days;
  const fit = Number.parseInt(first(query.fit) ?? "", 10);
  if (Number.isFinite(fit)) filters.minFit = fit;
  const since = new Date(first(query.since) ?? "");
  if (!Number.isNaN(since.getTime())) filters.firstSeenSince = since;
  return filters;
}

/** URLSearchParams (a link, a form's hidden query string) as a FeedQuery: repeated keys become arrays. */
export function feedQueryFromSearchParams(params: URLSearchParams): FeedQuery {
  const query: FeedQuery = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    query[key] = values.length === 1 ? values[0] : values;
  }
  return query;
}

/** Feed filters from URLSearchParams. */
export function feedFiltersFromSearchParams(params: URLSearchParams): FeedFilters {
  return feedFiltersFromQuery(feedQueryFromSearchParams(params));
}

export function feedFiltersToQuery(filters: FeedFilters): string {
  const params = new URLSearchParams();
  if (filters.include?.length) params.set("q", filters.include.join(","));
  if (filters.exclude?.length) params.set("not", filters.exclude.join(","));
  for (const l of filters.locations ?? []) params.append("loc", l);
  if (filters.postedWithinDays) params.set("days", String(filters.postedWithinDays));
  if (filters.minFit != null) params.set("fit", String(filters.minFit));
  if (filters.firstSeenSince) params.set("since", filters.firstSeenSince.toISOString());
  return params.toString();
}

/**
 * The query string for one page of the Feed: the selected SavedView (`view`), else the filters,
 * plus `page` when past the first. Filter links leave `page` out, so changing a filter goes back to page 1.
 */
export function feedPageQuery({ view, filters }: { view: { id: number } | null; filters: FeedFilters }, page: number): string {
  const params = new URLSearchParams(view ? { view: String(view.id) } : feedFiltersToQuery(filters));
  if (page > 1) params.set("page", String(page));
  return params.toString();
}

function splitKeywords(value: string | undefined): string[] {
  return (value ?? "").split(",").map((k) => k.trim()).filter(Boolean);
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function all(value: string | string[] | undefined): string[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}
