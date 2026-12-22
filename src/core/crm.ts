import { createApplications } from "./applications";
import { backupDatabase, type BackupResult } from "./backup";
import { createCompanies } from "./companies";
import type { CoreContext } from "./context";
import type { Db } from "./db/client";
import { createFeed } from "./feed";
import { createFit } from "./fit";
import { createNotesAndContacts } from "./notes-contacts";
import type { Ports } from "./ports";
import { createSettings } from "./settings";
import { createSync, DEFAULT_INACTIVE_AFTER_FAILURES } from "./sync";
import { createTailorAndApply } from "./tailor-and-apply";

export type { ApplicationDetail, ApplicationSummary, BoardColumn, StatusHistoryEntry } from "./applications";
export { InvalidTransitionError } from "./applications";
export type { BackupResult } from "./backup";
export type { ManualJobInput, SeedCompany } from "./companies";
export { manualSlug } from "./companies";
export type { CoreContext } from "./context";
export type { FeedJob, FeedPage, FeedPaging, JobDetail, SavedView } from "./feed";
export type { Profile } from "./fit";
export type { LooseFilterConfig } from "./loose-filter";
export type { FitSettings, NotificationSettings } from "./settings";
export type { BoardSyncResult, SyncOptions, SyncReport } from "./sync";
export { DEFAULT_FIT_THRESHOLD, DEFAULT_INACTIVE_AFTER_FAILURES, DEFAULT_STAFFING_AGENCIES } from "./sync";
export type { ResumeLinkResult, TailoringStarted } from "./tailor-and-apply";

/** v1 is single-user; every user-owned row is written with this id. */
export const DEFAULT_USER_ID = "local";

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

/**
 * The CRM core. All behaviour lives in the core modules composed here; the
 * Next.js UI and the scripts are thin callers. Outside systems are reached only
 * through the injected ports.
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
  const ctx: CoreContext = { db, ports, userId };
  const settings = createSettings(ctx);
  const fit = createFit(ctx, { settings, profilePath });
  const feed = createFeed(ctx, { fit, settings });
  const applications = createApplications(ctx);

  return {
    ...createCompanies(ctx, { fit }),
    ...createSync(ctx, { settings, fit, feed, concurrency, inactiveAfterFailures }),
    ...fit.operations,
    ...feed.operations,
    ...applications.operations,
    ...createNotesAndContacts(ctx, applications),
    ...createTailorAndApply(ctx, { applications, resumesDir }),

    /**
     * Nightly backup: snapshots the database into `backupDir` (consistent while the
     * app writes) and keeps the 14 most recent copies.
     */
    backup: (backupDir: string): Promise<BackupResult> => backupDatabase(ctx, backupDir),
  };
}

export type Crm = ReturnType<typeof createCrm>;
