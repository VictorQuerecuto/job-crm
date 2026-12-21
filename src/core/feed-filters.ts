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
}

interface FilterableJob {
  title: string;
  location: string;
  remote: boolean;
  postedAt: Date | null;
  firstSeenAt: Date;
}

/**
 * Stored Jobs already passed the loose filter (US, Remote-US or Florida), so a
 * remote Job here is a Remote-US Job.
 */
const LOCATION_MATCHERS: Record<FeedLocation, (job: FilterableJob) => boolean> = {
  "remote-us": (job) => job.remote,
  orlando: (job) => /\borlando\b/i.test(job.location),
  florida: (job) => /\bflorida\b|,\s*FL\b/i.test(job.location),
};

const DAY_MS = 86_400_000;

export function matchesFeedFilters(job: FilterableJob, filters: FeedFilters, now: Date): boolean {
  const title = job.title.toLowerCase();
  const include = clean(filters.include);
  if (include.length > 0 && !include.some((k) => title.includes(k))) return false;
  if (clean(filters.exclude).some((k) => title.includes(k))) return false;
  const locations = filters.locations ?? [];
  if (locations.length > 0 && !locations.some((l) => LOCATION_MATCHERS[l]?.(job))) return false;
  if (filters.postedWithinDays != null && filters.postedWithinDays > 0) {
    const posted = (job.postedAt ?? job.firstSeenAt).getTime();
    if (posted < now.getTime() - filters.postedWithinDays * DAY_MS) return false;
  }
  return true;
}

function clean(keywords: string[] | undefined): string[] {
  return (keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
}
