import { and, eq, notInArray, sql } from "drizzle-orm";
import { atsClients } from "./ats";
import { mapWithConcurrency } from "./concurrency";
import type { CoreContext } from "./context";
import { companies, jobs, type Company } from "./db/schema";
import type { Feed } from "./feed";
import { type FeedFilters, feedFiltersToQuery } from "./feed-filters";
import type { Fit } from "./fit";
import { cleanTerms, type LooseFilterConfig, loadLooseFilterConfig, passesLooseFilter } from "./loose-filter";
import type { NotificationSettings, Settings } from "./settings";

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
  /** New Jobs from this sync at or above the fit threshold, and the Feed link showing them. */
  newMatches: { count: number; href: string };
}

export interface SyncOptions {
  /** Scheduled syncs pass true: afterwards, one Notification reports new Jobs at or above the fit threshold. */
  notify?: boolean;
}

export const DEFAULT_FIT_THRESHOLD = 70;
export const DEFAULT_INACTIVE_AFTER_FAILURES = 7;

/** Well-known staffing agencies and contract-staffing firms, used until the user edits the list. */
export const DEFAULT_STAFFING_AGENCIES = [
  "Robert Half",
  "TEKsystems",
  "Insight Global",
  "Randstad",
  "Kforce",
  "Apex Systems",
  "Aerotek",
  "Adecco",
  "ManpowerGroup",
  "Experis",
  "Kelly Services",
  "Hays",
  "Akkodis",
  "Modis",
  "Collabera",
  "CyberCoders",
  "Motion Recruitment",
  "Jobot",
  "Beacon Hill Staffing Group",
  "Revature",
  "Actalent",
  "Allegis Group",
  "Harnham",
];

const normalizeCompanyName = (name: string) => name.trim().toLowerCase();

interface SyncDeps {
  settings: Settings;
  fit: Fit;
  feed: Feed;
  /** Max boards fetched at once. */
  concurrency: number;
  /** Consecutive failed fetches after which a board is marked inactive and no longer synced. */
  inactiveAfterFailures: number;
}

/** Sync: fetching boards through the loose filter and the staffing-agency blocklist, then notifying. */
export function createSync({ db, ports, userId }: CoreContext, { settings, fit, feed, concurrency, inactiveAfterFailures }: SyncDeps) {
  function loadNotificationSettings(): NotificationSettings {
    return { fitThreshold: DEFAULT_FIT_THRESHOLD, ...settings.read("notifications", {}) };
  }

  function staffingAgencyBlocklist(): string[] {
    return settings.read("staffingAgencyBlocklist", DEFAULT_STAFFING_AGENCIES);
  }

  async function syncCompany(company: Company, looseFilter: LooseFilterConfig): Promise<BoardSyncResult> {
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
    const kept = fetched.jobs.filter((job) => passesLooseFilter(job, looseFilter));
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
    /**
     * Fetches every active, unblocked board with a known ATS client and upserts Jobs passing the loose filter.
     * Companies named on the staffing-agency blocklist are skipped.
     * Open Jobs a successful fetch no longer lists are closed; failed fetches close nothing,
     * and a board failing `inactiveAfterFailures` times in a row is marked inactive.
     */
    async sync(options: SyncOptions = {}): Promise<SyncReport> {
      const startedAt = ports.clock.now();
      const agencies = new Set(staffingAgencyBlocklist().map(normalizeCompanyName));
      const looseFilter = loadLooseFilterConfig(settings);
      const targets = db
        .select()
        .from(companies)
        .where(and(eq(companies.userId, userId), eq(companies.active, true), eq(companies.blocked, false)))
        .all()
        .filter((c) => atsClients[c.ats] && !agencies.has(normalizeCompanyName(c.name)));
      const boards = await mapWithConcurrency(targets, concurrency, (company) => syncCompany(company, looseFilter));
      await fit.rescoreAll();
      const matchFilters: FeedFilters = { minFit: loadNotificationSettings().fitThreshold, firstSeenSince: startedAt };
      const newMatches = { count: feed.feedJobs(matchFilters).length, href: `/?${feedFiltersToQuery(matchFilters)}` };
      if (options.notify && newMatches.count > 0) {
        await ports.notifier.notify({
          title: `${newMatches.count} new ${newMatches.count === 1 ? "match" : "matches"}`,
          body: `Jobs at or above fit ${matchFilters.minFit} from today's sync.`,
          url: newMatches.href,
        });
      }
      return { boards, newMatches };
    },

    async getNotificationSettings(): Promise<NotificationSettings> {
      return loadNotificationSettings();
    },

    async updateNotificationSettings(changes: Partial<NotificationSettings>): Promise<NotificationSettings> {
      const next = { ...loadNotificationSettings(), ...changes };
      next.fitThreshold = Math.min(100, Math.max(0, Math.round(Number(next.fitThreshold) || 0)));
      settings.write("notifications", next);
      return next;
    },

    /** Which fetched Jobs sync stores: title keywords and extra US location terms. */
    async getLooseFilterConfig(): Promise<LooseFilterConfig> {
      return loadLooseFilterConfig(settings);
    },

    /** Saves the loose-filter config; it applies from the next sync (stored Jobs are kept). */
    async updateLooseFilterConfig(changes: Partial<LooseFilterConfig>): Promise<LooseFilterConfig> {
      const current = loadLooseFilterConfig(settings);
      const next: LooseFilterConfig = {
        titleInclude: cleanTerms(changes.titleInclude ?? current.titleInclude),
        titleExclude: cleanTerms(changes.titleExclude ?? current.titleExclude),
        extraLocations: cleanTerms(changes.extraLocations ?? current.extraLocations),
      };
      settings.write("looseFilter", next);
      return next;
    },

    /** Company names treated as staffing agencies; sync skips them. A default list ships until edited. */
    async getStaffingAgencyBlocklist(): Promise<string[]> {
      return staffingAgencyBlocklist();
    },

    async setStaffingAgencyBlocklist(names: string[]): Promise<void> {
      settings.write("staffingAgencyBlocklist", cleanTerms(names));
    },
  };
}
