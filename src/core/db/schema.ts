import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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

export type Company = typeof companies.$inferSelect;
export type Job = typeof jobs.$inferSelect;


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
