import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";

describe("Greenhouse sync", () => {
  it("stores only Jobs passing the loose filter and shows them in the Feed", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");

    await crm.sync();

    const feed = await crm.listFeed();
    expect(feed.map((j) => j.title).sort()).toEqual([
      "Security Engineer",
      "Software Engineer - Application Platform",
      "Software Engineer - Full Stack",
    ]);
  });
});

describe("re-sync", () => {
  it("upserts by (Company, ATS job id) without duplicating rows", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");
    clock.set("2026-12-21T12:00:00Z");
    await crm.sync();

    http.replay(FIGMA_BOARD, "greenhouse/figma-later.json");
    clock.set("2026-12-22T07:00:00Z");
    await crm.sync();

    const feed = await crm.listFeed();
    expect(feed.map((j) => j.title).sort()).toEqual([
      "Senior Security Engineer",
      "Software Engineer - Application Platform",
      "Software Engineer - Full Stack",
    ]);
  });
});

describe("stored Job", () => {
  it("keeps full description, URL, location, posted at, first seen and last seen", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");
    clock.set("2026-12-21T12:00:00Z");
    await crm.sync();
    clock.set("2026-12-22T07:00:00Z");
    await crm.sync();

    const [listed] = (await crm.listFeed()).filter((j) => j.title === "Software Engineer - Application Platform");
    const job = await crm.getJob(listed.id);

    expect(job).toMatchObject({
      company: "Figma",
      title: "Software Engineer - Application Platform",
      location: "Miami, FL",
      url: "https://boards.greenhouse.io/figma/jobs/6242561004?gh_jid=6242561004",
      firstSeenAt: new Date("2026-12-21T12:00:00Z"),
      lastSeenAt: new Date("2026-12-22T07:00:00Z"),
      postedAt: new Date("2026-11-06T12:11:16-05:00"),
      state: "open",
    });
    // Shown sanitized: the saved third-party HTML keeps its formatting but loses attributes.
    expect(job!.description.startsWith("<div><p>Figma is growing our team")).toBe(true);
  });
});

describe("loose filter", () => {
  /** A Greenhouse board response in the recorded shape (see fixtures/greenhouse/figma.json). */
  function greenhouseBoard(postings: Array<{ title: string; location: string }>) {
    return JSON.stringify({
      jobs: postings.map((p, i) => ({
        id: 1000 + i,
        title: p.title,
        absolute_url: `https://boards.greenhouse.io/acme/jobs/${1000 + i}`,
        location: { name: p.location },
        content: "&lt;p&gt;About the role&lt;/p&gt;",
        first_published: "2026-12-01T09:00:00-05:00",
        updated_at: "2026-12-01T09:00:00-05:00",
      })),
      meta: { total: postings.length },
    });
  }

  it("keeps US, Remote-US and Florida engineering roles and drops everything else", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    http.respond("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true", {
      status: 200,
      body: greenhouseBoard([
        { title: "Backend Engineer", location: "Remote - US" },
        { title: "Frontend Developer", location: "Orlando, FL" },
        { title: "Site Reliability Engineer", location: "Florida" },
        { title: "Software Engineer", location: "Remote (United States)" },
        { title: "Full Stack Engineer", location: "Austin, TX" },
        { title: "Software Engineer", location: "Toronto, Canada" },
        { title: "Software Engineer", location: "Remote - Canada" },
        { title: "Backend Engineer", location: "London, England" },
        { title: "Product Designer", location: "Remote - US" },
        { title: "Recruiter, Engineering", location: "New York, NY" },
      ]),
    });

    await crm.sync();

    const kept = (await crm.listFeed()).map((j) => `${j.title} @ ${j.location}`).sort();
    expect(kept).toEqual([
      "Backend Engineer @ Remote - US",
      "Frontend Developer @ Orlando, FL",
      "Full Stack Engineer @ Austin, TX",
      "Site Reliability Engineer @ Florida",
      "Software Engineer @ Remote (United States)",
    ]);
  });
});

describe("seeding Companies", () => {
  it("adds Greenhouse boards from the dataset once and skips ATSs the CRM doesn't support", async () => {
    const { crm, http } = createTestCrm();
    const rows = [
      { name: "Figma", platform: "greenhouse", slug: "figma" },
      { name: "Bigcorp", platform: "workday", slug: "bigcorp" },
    ];

    expect(await crm.seedCompanies(rows)).toEqual({ inserted: 1 });
    expect(await crm.seedCompanies(rows)).toEqual({ inserted: 0 });

    await crm.sync();
    expect(http.requested).toEqual([FIGMA_BOARD]);
  });
});
