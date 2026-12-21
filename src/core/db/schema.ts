import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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
