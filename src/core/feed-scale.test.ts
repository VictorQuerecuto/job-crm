import { describe, expect, it } from "vitest";
import type { StatementRead } from "@/test/db-reads";
import { createTestCrm } from "@/test/harness";

const BOARD = (slug: string) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`;
const COMPANIES = 5;
const JOBS_PER_COMPANY = 5_000;

/** Five Jobs per Company are in Orlando; the rest are in Austin. */
const isOrlando = (i: number) => i % 1000 === 1;

function greenhouseBoard(company: number) {
  return JSON.stringify({
    jobs: Array.from({ length: JOBS_PER_COMPANY }, (_, i) => ({
      id: company * JOBS_PER_COMPANY + i,
      title: i % 2 ? "Backend Engineer" : "Senior Backend Engineer",
      absolute_url: `https://boards.greenhouse.io/c${company}/jobs/${i}`,
      location: { name: isOrlando(i) ? "Orlando, FL" : "Austin, TX" },
      content: "&lt;p&gt;About the role: TypeScript, Postgres, distributed systems.&lt;/p&gt;",
      first_published: "2026-12-01T09:00:00-05:00",
      updated_at: "2026-12-01T09:00:00-05:00",
    })),
    meta: { total: JOBS_PER_COMPANY },
  });
}

/** A test CRM holding 25,000 open Jobs. */
async function crmWith25kJobs() {
  const t = createTestCrm();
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
});
