import { describe, expect, it } from "vitest";
import type { StatementRead } from "@/test/db-reads";
import { createTestCrm } from "@/test/harness";

const BOARD = (slug: string) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`;
const COMPANIES = 5;
const JOBS_PER_COMPANY = 5_000;

/** Five Jobs per Company are in Orlando; the rest are remote, from Austin. */
const isOrlando = (i: number) => i % 1000 === 1;

function greenhouseBoard(company: number) {
  return JSON.stringify({
    jobs: Array.from({ length: JOBS_PER_COMPANY }, (_, i) => ({
      id: company * JOBS_PER_COMPANY + i,
      title: i % 2 ? "Backend Engineer" : "Senior Backend Engineer",
      absolute_url: `https://boards.greenhouse.io/c${company}/jobs/${i}`,
      location: { name: isOrlando(i) ? "Orlando, FL" : "Remote - Austin, TX" },
      content: "&lt;p&gt;About the role: TypeScript, Postgres, distributed systems.&lt;/p&gt;",
      first_published: "2026-12-01T09:00:00-05:00",
      updated_at: "2026-12-01T09:00:00-05:00",
    })),
    meta: { total: JOBS_PER_COMPANY },
  });
}

/** A test CRM holding 25,000 open Jobs; with `visitedBefore`, the Feed was last visited the day before they arrived. */
async function crmWith25kJobs({ visitedBefore = false } = {}) {
  const t = createTestCrm();
  if (visitedBefore) {
    t.clock.set("2026-12-20T09:00:00Z");
    await t.crm.recordFeedVisit();
    t.clock.set("2026-12-21T09:00:00Z");
  }
  const seeds = Array.from({ length: COMPANIES }, (_, c) => ({ name: `Company ${c}`, platform: "greenhouse" as const, slug: `c${c}` }));
  await t.crm.seedCompanies(seeds);
  seeds.forEach((s, c) => t.http.respond(BOARD(s.slug), { status: 200, body: greenhouseBoard(c) }));
  await t.crm.sync();
  return t;
}

/** Ids of the Jobs whose full row (anything beyond what filtering needs) was read. */
function jobsReadInFull(reads: StatementRead[]): Set<number> {
  const ids = new Set<number>();
  for (const read of reads) {
    const id = read.columns.indexOf("id");
    if (id < 0 || !read.columns.some((c) => c === "description" || c === "url")) continue;
    for (const row of read.rows) ids.add(row[id] as number);
  }
  return ids;
}

describe("the Feed at scale", () => {
  it("opening the Feed reads full rows only for the Jobs it shows", { timeout: 60_000 }, async () => {
    const { crm, dbReads } = await crmWith25kJobs();

    const { result: feed, reads } = await dbReads.during(() => crm.openFeed({ loc: "orlando", not: "senior" }));

    expect(feed.jobs).toHaveLength(COMPANIES * 5);
    expect(feed.jobs.every((j) => j.title === "Backend Engineer" && j.location === "Orlando, FL")).toBe(true);
    const shown = new Set(feed.jobs.map((j) => j.id));
    const readButNotShown = [...jobsReadInFull(reads)].filter((id) => !shown.has(id));
    expect(readButNotShown.length).toBe(0);
  });

  it("each page of the unfiltered Feed opens in under 2 seconds and reads at most 50 full rows", { timeout: 60_000 }, async () => {
    const { crm, dbReads } = await crmWith25kJobs();
    const total = COMPANIES * JOBS_PER_COMPANY;
    const lastPage = Math.ceil(total / 50);

    // Page 1 last: opening it records a visit, after which nothing is new.
    for (const page of [2, 250, lastPage, 1]) {
      const started = performance.now();
      const { result: feed, reads } = await dbReads.during(() => crm.openFeed({ page: String(page) }));
      const elapsed = performance.now() - started;

      expect(feed.paging).toEqual({ page, pageCount: lastPage, total, from: (page - 1) * 50 + 1, to: Math.min(page * 50, total) });
      expect(feed.jobs.length).toBeLessThanOrEqual(50);
      expect(feed.newCount).toBe(total);
      expect(jobsReadInFull(reads).size).toBeLessThanOrEqual(50);
      expect(elapsed).toBeLessThan(2_000);
    }
  });

  it("a location-filtered Feed opens in under 2 seconds and reads full rows only for its page", { timeout: 60_000 }, async () => {
    const { crm, dbReads } = await crmWith25kJobs();

    const started = performance.now();
    const { result: feed, reads } = await dbReads.during(() => crm.openFeed({ loc: "orlando", page: "1" }));
    const elapsed = performance.now() - started;

    expect(feed.paging).toEqual({ page: 1, pageCount: 1, total: COMPANIES * 5, from: 1, to: COMPANIES * 5 });
    expect([...jobsReadInFull(reads)].sort()).toEqual(feed.jobs.map((j) => j.id).sort());
    expect(elapsed).toBeLessThan(2_000);
  });

  it("a broad location filter opens any page in under 2 seconds, scanning the matching Jobs only once", { timeout: 60_000 }, async () => {
    const { crm, dbReads } = await crmWith25kJobs({ visitedBefore: true });
    const total = COMPANIES * JOBS_PER_COMPANY;
    const remote = total - COMPANIES * 5;

    const started = performance.now();
    const { result: feed, reads } = await dbReads.during(() => crm.openFeed({ loc: "remote-us", page: "2" }));
    const elapsed = performance.now() - started;

    expect(feed.paging).toEqual({ page: 2, pageCount: Math.ceil(remote / 50), total: remote, from: 51, to: 100 });
    expect(feed.jobs.every((j) => j.location === "Remote - Austin, TX")).toBe(true);
    expect(feed.newCount).toBe(remote);
    expect([...jobsReadInFull(reads)].sort()).toEqual(feed.jobs.map((j) => j.id).sort());
    const rowsRead = reads.reduce((n, read) => n + read.rows.length, 0);
    expect(rowsRead).toBeLessThan(total + 1_000);
    expect(elapsed).toBeLessThan(2_000);
  });
});
