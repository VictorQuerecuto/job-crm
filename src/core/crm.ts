import { join } from "node:path";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { atsClients } from "./ats";
import { mapWithConcurrency } from "./concurrency";
import type { Db } from "./db/client";
import { backupDatabase, type BackupResult } from "./backup";
import { addCompanyFromUrl, discoverCompanies, type DiscoveryOptions } from "./discovery";
import { applications, companies, feedVisits, jobs, savedViews, settings, statusChanges, type Company } from "./db/schema";
import {
  type FeedFilters,
  type FeedQuery,
  feedFiltersFromQuery,
  feedFiltersFromSearchParams,
  feedFiltersToQuery,
  matchesFeedFilters,
} from "./feed-filters";
import { combineKeywords, fitScore, profileKeywords, type Keyword } from "./fit-score";
import { importResumes, type ImportReport } from "./import-resumes";
import { cleanTerms, DEFAULT_LOOSE_FILTER, type LooseFilterConfig, passesLooseFilter } from "./loose-filter";
import { sanitizeDescription } from "./sanitize-html";
import { buildTailoringPrompt, isResumeFileFor } from "./tailoring";
import { createNotesAndContacts, type ContactEntry, type FollowUp, type NoteEntry } from "./notes-contacts";
import type { Ports, TailoringRequest, TailoringResult } from "./ports";
import { APPLICATION_STATUSES, canChangeStatus, canTransition, type ApplicationStatus } from "./status";

/** v1 is single-user; every user-owned row is written with this id. */
export const DEFAULT_USER_ID = "local";

export interface SeedCompany {
  name: string;
  /** ATS name as it appears in the seed dataset; non-supported platforms are skipped. */
  platform: string;
  slug: string;
}

const STAFFING_AGENCY_BLOCKLIST = "staffingAgencyBlocklist";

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

export interface SavedView {
  id: number;
  name: string;
  filters: FeedFilters;
}

export interface JobDetail extends Omit<FeedJob, "isNew" | "postedDaysAgo"> {
  /** Sanitized HTML: formatting and safe links only. */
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
  /** New Jobs from this sync at or above the fit threshold, and the Feed link showing them. */
  newMatches: { count: number; href: string };
}

/** Fit-score settings. */
export interface FitSettings {
  /** Extra keywords on top of those taken from the profile. */
  keywords: string[];
}

/** The master profile as shown on the Profile page. */
export type Profile =
  | { ok: true; path: string; markdown: string; keywords: Keyword[] }
  | { ok: false; path: string; error: string };

/** Settings for the post-sync high-fit notification. */
export interface NotificationSettings {
  /** New Jobs with a fit score at or above this (0–100) count as matches. */
  fitThreshold: number;
}

export const DEFAULT_FIT_THRESHOLD = 70;
const NOTIFICATION_SETTINGS = "notifications";

export interface SyncOptions {
  /** Scheduled syncs pass true: afterwards, one Notification reports new Jobs at or above the fit threshold. */
  notify?: boolean;
}

const FIT_SETTINGS = "fit";
const FIT_SCORED_WITH = "fit.scoredWith";
const DEFAULT_FIT_SETTINGS: FitSettings = { keywords: [] };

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
export interface ApplicationSummary extends FollowUp {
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
  /** When the Application moved to Applied; null until then. */
  appliedAt: Date | null;
  /** The tailored resume PDF sent with this Application, if any. */
  resumePdfPath: string | null;
  /** Every StatusChange, oldest first. The first entry (from null) is the save. */
  history: StatusHistoryEntry[];
  /** Notes on the timeline, oldest first. */
  notes: NoteEntry[];
  /** Linked Contacts, by name. */
  contacts: ContactEntry[];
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
  /** The tailor-resume skill's master profile: the single source of truth for profile facts. */
  profilePath: string;
  /** Folder the tailor-resume skill saves PDFs to; the manual bridge watches it. */
  resumesDir?: string;
}

export interface ResumeLinkResult {
  /** Path of the PDF that was linked, or null if no new matching PDF was found. */
  linked: string | null;
  application: ApplicationDetail;
}

export const DEFAULT_INACTIVE_AFTER_FAILURES = 7;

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
  followUpOn: applications.followUpOn,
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
  profilePath,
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

  function loadNotificationSettings(): NotificationSettings {
    return {
      fitThreshold: DEFAULT_FIT_THRESHOLD,
      ...readSetting<Partial<NotificationSettings>>(NOTIFICATION_SETTINGS, {}),
    };
  }

  function loadFitSettings(): FitSettings {
    return { ...DEFAULT_FIT_SETTINGS, ...readSetting<Partial<FitSettings>>(FIT_SETTINGS, {}) };
  }

  /** The master profile text, or null when the file can't be read. */
  async function readProfile(): Promise<string | null> {
    try {
      return await ports.fs.readText(profilePath);
    } catch {
      return null;
    }
  }

  /** What the current scores were computed from, so a changed profile file can be detected. */
  async function fitInputs() {
    const fit = loadFitSettings();
    const profile = await readProfile();
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([profilePath, profile, fit.keywords]))
      .digest("hex");
    return { fit, profile, fingerprint };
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
    writeSetting(FIT_SCORED_WITH, fingerprint);
  }

  function loadLooseFilterConfig(): LooseFilterConfig {
    return { ...DEFAULT_LOOSE_FILTER, ...readSetting<Partial<LooseFilterConfig>>("looseFilter", {}) };
  }

  function staffingAgencyBlocklist(): string[] {
    return readSetting<string[]>(STAFFING_AGENCY_BLOCKLIST, DEFAULT_STAFFING_AGENCIES);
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
    const looseFilter = loadLooseFilterConfig();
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
    const extraUsLocations = loadLooseFilterConfig().extraLocations;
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

  const crmLayer = createNotesAndContacts({ db, ports, userId });

  function applicationSummaries() {
    return db
      .select(applicationColumns)
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(companies, eq(jobs.companyId, companies.id));
  }

  function toSummary({ followUpOn, ...row }: Omit<ApplicationSummary, keyof FollowUp> & { followUpOn: Date | null }): ApplicationSummary {
    return { ...row, ...crmLayer.followUp(followUpOn) };
  }

  function findApplication(id: number): ApplicationSummary | null {
    const row = applicationSummaries().where(and(eq(applications.userId, userId), eq(applications.id, id))).get();
    return row ? toSummary(row) : null;
  }
  const toSavedView = (row: { id: number; name: string; filters: string }): SavedView => ({
    id: row.id,
    name: row.name,
    filters: JSON.parse(row.filters) as FeedFilters,
  });
  const viewColumns = { id: savedViews.id, name: savedViews.name, filters: savedViews.filters };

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

  async function refreshFitScores(): Promise<{ rescored: boolean }> {
    const { fingerprint } = await fitInputs();
    if (fingerprint === readSetting<string | null>(FIT_SCORED_WITH, null)) return { rescored: false };
    await rescoreAll();
    return { rescored: true };
  }

  function requireApplication(id: number): ApplicationSummary {
    const application = findApplication(id);
    if (!application) throw new Error(`Application ${id} not found`);
    return application;
  }

  /**
   * The one place an Application's status changes: checks `allowed` (the status
   * machine by default), logs the StatusChange at the Clock time and, on any
   * move to Applied, sets applied-at. Throws InvalidTransitionError if not allowed.
   */
  function transition(
    applicationId: number,
    to: ApplicationStatus,
    set: Partial<typeof applications.$inferInsert> = {},
    allowed: (from: ApplicationStatus, to: ApplicationStatus) => boolean = canTransition,
  ): ApplicationSummary {
    const { status: from } = requireApplication(applicationId);
    if (!allowed(from, to)) throw new InvalidTransitionError(from, to);
    const now = ports.clock.now();
    db.transaction((tx) => {
      tx.update(applications)
        .set({ ...set, ...(to === "Applied" ? { appliedAt: now } : {}), status: to, updatedAt: now })
        .where(eq(applications.id, applicationId))
        .run();
      tx.insert(statusChanges).values({ userId, applicationId, from, to, at: now }).run();
    });
    return findApplication(applicationId)!;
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
    const extra = db
      .select({
        appliedAt: applications.appliedAt,
        resumePdfPath: applications.resumePdfPath,
        gaps: applications.tailoringGaps,
        tailoringError: applications.tailoringError,
      })
      .from(applications)
      .where(eq(applications.id, id))
      .get()!;
    const history = db
      .select({ from: statusChanges.from, to: statusChanges.to, at: statusChanges.at })
      .from(statusChanges)
      .where(eq(statusChanges.applicationId, id))
      .orderBy(asc(statusChanges.at), asc(statusChanges.id))
      .all();
    return {
      ...summary,
      ...extra,
      gaps: extra.gaps ? (JSON.parse(extra.gaps) as string[]) : [],
      history,
      notes: crmLayer.notesFor(id),
      contacts: crmLayer.contactsFor(id),
    };
  }

  async function finishTailoring(applicationId: number, run: Promise<TailoringResult>): Promise<ApplicationDetail> {
    let result: TailoringResult;
    try {
      result = await run;
    } catch (error) {
      result = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    const outcome = result.ok
      ? { resumePdfPath: result.pdfPath, tailoringGaps: JSON.stringify(result.gaps), tailoringError: null }
      : { tailoringError: result.error || "Tailoring failed" };
    if (requireApplication(applicationId).status === "Tailoring") {
      transition(applicationId, "Saved", outcome);
    } else {
      // The user moved it on while the provider ran; keep their status, still record the outcome.
      db.update(applications).set({ ...outcome, updatedAt: ports.clock.now() }).where(eq(applications.id, applicationId)).run();
    }
    return (await getApplication(applicationId))!;
  }

  const ctx = { db, ports, userId };

  return {
    /**
     * Nightly backup: snapshots the database into `backupDir` (consistent while the
     * app writes) and keeps the 14 most recent copies.
     */
    backup: (backupDir: string): Promise<BackupResult> => backupDatabase(ctx, backupDir),

    /** Monthly Common Crawl scan for new ATS boards; see discovery.ts. */
    discoverCompanies: (opts?: DiscoveryOptions) => discoverCompanies(ctx, opts),

    /** Adds the board behind a pasted careers, board or posting URL as a manual Company. */
    addCompanyFromUrl: (url: string) => addCompanyFromUrl(ctx, url),

    /** This user's Companies, by name. */
    async listCompanies(): Promise<Array<Pick<Company, "id" | "ats" | "slug" | "name" | "source" | "blocked" | "active">>> {
      return db
        .select({
          id: companies.id,
          ats: companies.ats,
          slug: companies.slug,
          name: companies.name,
          source: companies.source,
          blocked: companies.blocked,
          active: companies.active,
        })
        .from(companies)
        .where(eq(companies.userId, userId))
        .orderBy(companies.name)
        .all();
    },

    ...crmLayer.methods,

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
    async sync(options: SyncOptions = {}): Promise<SyncReport> {
      const startedAt = ports.clock.now();
      const agencies = new Set(staffingAgencyBlocklist().map(normalizeCompanyName));
      const targets = db
        .select()
        .from(companies)
        .where(and(eq(companies.userId, userId), eq(companies.active, true), eq(companies.blocked, false)))
        .all()
        .filter((c) => atsClients[c.ats] && !agencies.has(normalizeCompanyName(c.name)));
      const boards = await mapWithConcurrency(targets, concurrency, syncCompany);
      await rescoreAll();
      const matchFilters: FeedFilters = { minFit: loadNotificationSettings().fitThreshold, firstSeenSince: startedAt };
      const newMatches = { count: feedJobs(matchFilters).length, href: `/?${feedFiltersToQuery(matchFilters)}` };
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
      writeSetting(NOTIFICATION_SETTINGS, next);
      return next;
    },

    async getFitSettings(): Promise<FitSettings> {
      return loadFitSettings();
    },

    /** Saves fit-score settings and recomputes every Job's fit score. */
    async updateFitSettings(changes: Partial<FitSettings>): Promise<FitSettings> {
      const current = loadFitSettings();
      const next: FitSettings = {
        keywords: changes.keywords
          ? [...new Set(changes.keywords.map((k) => k.trim()).filter(Boolean))]
          : current.keywords,
      };
      writeSetting(FIT_SETTINGS, next);
      await rescoreAll();
      return next;
    },

    /** The master profile, read-only, with the weighted keywords the fit score takes from it. */
    async getProfile(): Promise<Profile> {
      const path = profilePath;
      const markdown = await readProfile();
      if (markdown === null) return { ok: false, path, error: `Couldn't read the master profile at ${path}.` };
      return { ok: true, path, markdown, keywords: profileKeywords(markdown) };
    },

    /** Recomputes fit scores if the profile file (or settings) changed since they were last computed. */
    refreshFitScores,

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
      const added = db.transaction((tx) => {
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
      await rescoreAll();
      return added;
    },

    /**
     * One-time import of past tailored resume PDFs from `dir`. See import-resumes.ts.
     * Safe to re-run: files already imported are left alone.
     */
    async importResumes(dir: string): Promise<ImportReport> {
      return importResumes({ db, ports, userId }, dir);
    },

    /**
     * One Job with its full saved description, or null if it isn't this user's.
     * The description is third-party HTML, returned sanitized and safe to render.
     */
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
      return row ? { ...row, description: sanitizeDescription(row.description) } : null;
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
     * The status form: moves an Application to `to` and logs the StatusChange at the
     * Clock time. Never enters Tailoring (only startTailoring does). Throws
     * InvalidTransitionError if the move isn't allowed.
     */
    async changeStatus(applicationId: number, to: ApplicationStatus): Promise<ApplicationSummary> {
      return transition(applicationId, to, {}, canChangeStatus);
    },

    /** One Application with its status history, or null if it isn't this user's. */
    getApplication,

    /** Manual bridge: the prompt to paste into Claude Code when a tailoring run fails. */
    async manualTailoringPrompt(applicationId: number): Promise<string> {
      requireApplication(applicationId);
      return buildTailoringPrompt(tailoringRequest(applicationId), { resumesDir });
    },

    /**
     * Manual bridge: looks in the Resumes folder for a PDF named for this
     * Application's Company that was written since tailoring last started (or
     * since the save), and links the newest one. Called repeatedly while the
     * bridge is open, so finding nothing is a normal outcome.
     */
    async linkResumeFromFolder(applicationId: number): Promise<ResumeLinkResult> {
      requireApplication(applicationId);
      const application = (await getApplication(applicationId))!;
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
      const application = transition(applicationId, "Tailoring", { tailoringError: null }, (from) => from === "Saved");
      const run = Promise.resolve().then(() => ports.tailoring.tailor(tailoringRequest(applicationId)));
      return { application, finished: finishTailoring(applicationId, run) };
    },

    /**
     * Apply, step 1: opens the posting in the browser and shows the tailored PDF
     * (if any) in Finder. Changes nothing: the Application only becomes Applied
     * once the user confirms with confirmSubmitted().
     */
    async apply(applicationId: number): Promise<ApplicationDetail> {
      requireApplication(applicationId);
      const application = (await getApplication(applicationId))!;
      // Imported Applications have no posting URL; there is nothing to open.
      if (application.url.trim()) await ports.fs.openUrl(application.url);
      if (application.resumePdfPath) await ports.fs.reveal(application.resumePdfPath);
      return application;
    },

    /**
     * Apply, "Did you submit?" ✅: moves the Application to Applied and sets
     * applied at to the Clock time. (❌ needs no call: nothing changes.)
     * Throws InvalidTransitionError if the status machine forbids Applied.
     */
    async confirmSubmitted(applicationId: number): Promise<ApplicationDetail> {
      transition(applicationId, "Applied");
      return (await getApplication(applicationId))!;
    },

    /** Applications grouped into one column per status, in status-machine order; most recently changed first. */
    async listBoard(): Promise<BoardColumn[]> {
      const rows = applicationSummaries()
        .where(eq(applications.userId, userId))
        .orderBy(desc(applications.updatedAt), desc(applications.id))
        .all()
        .map(toSummary);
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

    /** Which fetched Jobs sync stores: title keywords and extra US location terms. */
    async getLooseFilterConfig(): Promise<LooseFilterConfig> {
      return loadLooseFilterConfig();
    },

    /** Saves the loose-filter config; it applies from the next sync (stored Jobs are kept). */
    async updateLooseFilterConfig(changes: Partial<LooseFilterConfig>): Promise<LooseFilterConfig> {
      const current = loadLooseFilterConfig();
      const next: LooseFilterConfig = {
        titleInclude: cleanTerms(changes.titleInclude ?? current.titleInclude),
        titleExclude: cleanTerms(changes.titleExclude ?? current.titleExclude),
        extraLocations: cleanTerms(changes.extraLocations ?? current.extraLocations),
      };
      writeSetting("looseFilter", next);
      return next;
    },

    /** Company names treated as staffing agencies; sync skips them. */
    async getStaffingAgencyBlocklist(): Promise<string[]> {
      return staffingAgencyBlocklist();
    },

    async setStaffingAgencyBlocklist(names: string[]): Promise<void> {
      const cleaned = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
      writeSetting(STAFFING_AGENCY_BLOCKLIST, cleaned);
    },

    /** Open Jobs for the Feed matching `filters`, best fit first, then newest. */
    async listFeed(filters: FeedFilters = {}): Promise<FeedJob[]> {
      return feedJobs(filters);
    },

    /** Records a Feed visit now; Jobs first seen up to now stop being marked new. */
    async recordFeedVisit(): Promise<void> {
      recordFeedVisit();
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
      await refreshFitScores();
      const jobs = feedJobs(filters);
      recordFeedVisit();
      return { filters, view, views: listViews(), jobs, newCount: jobs.filter((j) => j.isNew).length };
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
  };
}

export type Crm = ReturnType<typeof createCrm>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Manual Companies are keyed by a normalised name so "Bigcorp" and "bigcorp " share one. */
export function manualSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || name.toLowerCase();
}
