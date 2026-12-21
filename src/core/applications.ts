import { and, asc, desc, eq } from "drizzle-orm";
import type { CoreContext } from "./context";
import { applications, companies, jobs, statusChanges } from "./db/schema";
import { contactsFor, followUp, notesFor, type ContactEntry, type FollowUp, type NoteEntry } from "./notes-contacts";
import type { TailoringRequest } from "./ports";
import { APPLICATION_STATUSES, canChangeStatus, canTransition, type ApplicationStatus } from "./status";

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
  /** Every StatusChange, oldest first. The first entry (from null) is the save, or the import. */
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

export interface BoardColumn {
  status: ApplicationStatus;
  applications: ApplicationSummary[];
}

export type ApplicationUpdate = Partial<typeof applications.$inferInsert>;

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

/** Applications: saving Jobs, the status machine, the board and the Application page. */
export function createApplications(ctx: CoreContext) {
  const { db, ports, userId } = ctx;

  function applicationSummaries() {
    return db
      .select(applicationColumns)
      .from(applications)
      .innerJoin(jobs, eq(applications.jobId, jobs.id))
      .innerJoin(companies, eq(jobs.companyId, companies.id));
  }

  function toSummary({ followUpOn, ...row }: Omit<ApplicationSummary, keyof FollowUp> & { followUpOn: Date | null }): ApplicationSummary {
    return { ...row, ...followUp(followUpOn, ports.clock.now()) };
  }

  function findApplication(id: number): ApplicationSummary | null {
    const row = applicationSummaries().where(and(eq(applications.userId, userId), eq(applications.id, id))).get();
    return row ? toSummary(row) : null;
  }

  /** This user's Application, or throws if there's no such Application. */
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
    set: ApplicationUpdate = {},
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

  /** Changes fields without a status change, bumping updated-at. */
  function update(applicationId: number, set: ApplicationUpdate): void {
    db.update(applications).set({ ...set, updatedAt: ports.clock.now() }).where(eq(applications.id, applicationId)).run();
  }

  /** The posting an Application is for, as the TailoringProvider sees it (description as stored). */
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
      notes: notesFor(ctx, id),
      contacts: contactsFor(ctx, id),
    };
  }

  return {
    requireApplication,
    transition,
    update,
    tailoringRequest,
    getApplication,

    operations: {
      /**
       * Saves a Job: creates its Application in Saved (logging the first StatusChange)
       * and marks the Job saved, which moves it from the Feed to the board.
       * Saving an already-saved Job returns its existing Application.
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
    },
  };
}

export type Applications = ReturnType<typeof createApplications>;
