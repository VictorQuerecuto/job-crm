import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { APPLICATION_STATUSES } from "../status";

/**
 * Kept Postgres-compatible: plain text/integer columns, timestamps as
 * epoch-ms integers, no SQLite-only features. Every user-owned row carries userId.
 */

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

export const companies = sqliteTable(
  "companies",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    ats: text("ats", { enum: ["greenhouse", "lever", "ashby", "manual"] }).notNull(),
    /** Case preserved: Lever slugs are case-sensitive. */
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    source: text("source", { enum: ["seed", "commoncrawl", "manual"] }).notNull(),
    blocked: integer("blocked", { mode: "boolean" }).notNull().default(false),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    lastPolledAt: timestamp("last_polled_at"),
    lastLiveAt: timestamp("last_live_at"),
    /** Failed fetches in a row; reset by a successful fetch. Past the threshold the board goes inactive. */
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  },
  (t) => [uniqueIndex("companies_user_ats_slug").on(t.userId, t.ats, t.slug)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    companyId: integer("company_id")
      .notNull()
      .references(() => companies.id),
    atsJobId: text("ats_job_id").notNull(),
    title: text("title").notNull(),
    location: text("location").notNull(),
    remote: integer("remote", { mode: "boolean" }).notNull().default(false),
    url: text("url").notNull(),
    /** Full description (HTML) as fetched at sync time. */
    description: text("description").notNull(),
    postedAt: timestamp("posted_at"),
    firstSeenAt: timestamp("first_seen_at").notNull(),
    lastSeenAt: timestamp("last_seen_at").notNull(),
    state: text("state", { enum: ["open", "closed"] }).notNull().default("open"),
    fitScore: integer("fit_score"),
    triage: text("triage", { enum: ["new", "seen", "dismissed", "saved"] })
      .notNull()
      .default("new"),
  },
  (t) => [
    uniqueIndex("jobs_company_ats_job_id").on(t.companyId, t.atsJobId),
    index("jobs_user_state").on(t.userId, t.state),
    /** Feed order (fit score, then posted date, newest first): read backwards, it needs no sort. */
    index("jobs_feed_order").on(t.userId, t.state, t.fitScore, t.postedAt),
  ],
);

/** Per-user key/value Settings; `value` is JSON text. */
export const settings = sqliteTable(
  "settings",
  {
    userId: text("user_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

export type Company = typeof companies.$inferSelect;
export type Job = typeof jobs.$inferSelect;


/** A Job the user has chosen to pursue. At most one per Job. */
export const applications = sqliteTable(
  "applications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    jobId: integer("job_id")
      .notNull()
      .references(() => jobs.id),
    status: text("status", { enum: APPLICATION_STATUSES }).notNull(),
    resumePdfPath: text("resume_pdf_path"),
    /** JSON array of posting requirements the tailored resume couldn't cover. */
    /** JSON array of gap strings; same TEXT column, typed by Drizzle. */
    tailoringGaps: text("tailoring_gaps", { mode: "json" }).$type<string[]>(),
    /** Why the last tailoring run failed; cleared when a run starts. */
    tailoringError: text("tailoring_error"),
    appliedAt: timestamp("applied_at"),
    followUpOn: timestamp("follow_up_on"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (t) => [uniqueIndex("applications_job_id").on(t.jobId), index("applications_user_status").on(t.userId, t.status)],
);

/** Append-only log of status transitions. `from` is null for the row written when the Application is created. */
export const statusChanges = sqliteTable(
  "status_changes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id),
    from: text("from_status", { enum: APPLICATION_STATUSES }),
    to: text("to_status", { enum: APPLICATION_STATUSES }).notNull(),
    at: timestamp("at").notNull(),
  },
  (t) => [index("status_changes_application").on(t.applicationId)],
);

export type Application = typeof applications.$inferSelect;
export type StatusChange = typeof statusChanges.$inferSelect;
/** A named set of Feed filters; `filters` is the FeedFilters object as JSON. */
export const savedViews = sqliteTable(
  "saved_views",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    filters: text("filters").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [uniqueIndex("saved_views_user_name").on(t.userId, t.name)],
);

/** When each user last visited the Feed; drives the "new since last visit" marker. */
export const feedVisits = sqliteTable("feed_visits", {
  userId: text("user_id").primaryKey(),
  lastVisitAt: timestamp("last_visit_at").notNull(),
});

/** A timestamped note on an Application; an Application's notes form its timeline. */
export const notes = sqliteTable(
  "notes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [index("notes_application").on(t.applicationId)],
);

/** A person met along the way. `company` is free text: a Contact may work somewhere with no board. */
export const contacts = sqliteTable(
  "contacts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    role: text("role"),
    email: text("email"),
    linkedin: text("linkedin"),
    company: text("company"),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [index("contacts_user").on(t.userId)],
);

/** Many-to-many link between Applications and Contacts. */
export const applicationContacts = sqliteTable(
  "application_contacts",
  {
    applicationId: integer("application_id")
      .notNull()
      .references(() => applications.id),
    contactId: integer("contact_id")
      .notNull()
      .references(() => contacts.id),
  },
  (t) => [primaryKey({ columns: [t.applicationId, t.contactId] }), index("application_contacts_contact").on(t.contactId)],
);

export type Note = typeof notes.$inferSelect;
export type Contact = typeof contacts.$inferSelect;

/**
 * One Common Crawl discovery pass over an index. The newest `complete` row is
 * the index discovery last processed; incomplete runs are retried next time.
 */
export const discoveryRuns = sqliteTable(
  "discovery_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    /** Common Crawl index id, e.g. CC-MAIN-2026-51. */
    crawlId: text("crawl_id").notNull(),
    startedAt: timestamp("started_at").notNull(),
    finishedAt: timestamp("finished_at").notNull(),
    complete: integer("complete", { mode: "boolean" }).notNull(),
    pagesFetched: integer("pages_fetched").notNull(),
    pagesFailed: integer("pages_failed").notNull(),
    candidates: integer("candidates").notNull(),
    inserted: integer("inserted").notNull(),
  },
  (t) => [index("discovery_runs_user_crawl").on(t.userId, t.crawlId)],
);

export type DiscoveryRun = typeof discoveryRuns.$inferSelect;
