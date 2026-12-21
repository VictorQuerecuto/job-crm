import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const ACME_BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";

/** A Greenhouse board response in the recorded shape (see fixtures/greenhouse/figma.json). */
function greenhouseBoard(postings: Array<{ id: number; title: string }>) {
  return JSON.stringify({
    jobs: postings.map((p) => ({
      id: p.id,
      title: p.title,
      absolute_url: `https://boards.greenhouse.io/acme/jobs/${p.id}`,
      location: { name: "Remote - US" },
      content: `&lt;p&gt;About the ${p.title} role&lt;/p&gt;`,
      first_published: "2026-12-01T09:00:00-05:00",
      updated_at: "2026-12-01T09:00:00-05:00",
    })),
    meta: { total: postings.length },
  });
}

const BACKEND = { id: 1, title: "Backend Engineer" };
const FRONTEND = { id: 2, title: "Frontend Engineer" };

async function acmeWithTwoJobs() {
  const harness = createTestCrm();
  await harness.crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
  harness.http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard([BACKEND, FRONTEND]) });
  await harness.crm.sync();
  const feed = await harness.crm.listFeed();
  const frontendId = feed.find((j) => j.title === FRONTEND.title)!.id;
  return { ...harness, frontendId };
}

describe("closing Jobs", () => {
  it("closes an open Job missing from a successful fetch and hides it from the Feed", async () => {
    const { crm, http, frontendId } = await acmeWithTwoJobs();

    http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard([BACKEND]) });
    await crm.sync();

    expect((await crm.listFeed()).map((j) => j.title)).toEqual([BACKEND.title]);
    const closed = await crm.getJob(frontendId);
    expect(closed).toMatchObject({ title: FRONTEND.title, state: "closed" });
    expect(closed!.description).toBe("<p>About the Frontend Engineer role</p>");
  });

  it("closes every open Job when a successful fetch lists none", async () => {
    const { crm, http } = await acmeWithTwoJobs();

    http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard([]) });
    await crm.sync();

    expect(await crm.listFeed()).toEqual([]);
  });

  it.each([
    ["an HTTP error", { status: 500, body: "Internal Server Error" }],
    ["a 404 for a removed board", { status: 404, body: "Not Found" }],
    ["an unparseable body", { status: 200, body: "<html>maintenance</html>" }],
    ["a body without a jobs array", { status: 200, body: JSON.stringify({ error: "rate limited" }) }],
  ])("closes no Jobs when the fetch fails with %s", async (_, response) => {
    const { crm, http } = await acmeWithTwoJobs();

    http.respond(ACME_BOARD, response);
    const report = await crm.sync();

    expect(report.boards[0].ok).toBe(false);
    expect((await crm.listFeed()).map((j) => j.title).sort()).toEqual([BACKEND.title, FRONTEND.title]);
  });
});
