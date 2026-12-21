import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const ACME_BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";

interface Posting {
  title: string;
  location: string;
  /** ISO timestamp; defaults to 2026-12-01. */
  posted?: string;
}

/** A Greenhouse board response in the recorded shape (see fixtures/greenhouse/figma.json). */
function greenhouseBoard(postings: Posting[]) {
  return JSON.stringify({
    jobs: postings.map((p, i) => ({
      id: 1000 + i,
      title: p.title,
      absolute_url: `https://boards.greenhouse.io/acme/jobs/${1000 + i}`,
      location: { name: p.location },
      content: "&lt;p&gt;About the role&lt;/p&gt;",
      first_published: p.posted ?? "2026-12-01T09:00:00-05:00",
      updated_at: p.posted ?? "2026-12-01T09:00:00-05:00",
    })),
    meta: { total: postings.length },
  });
}

/** A test CRM whose Feed holds exactly these postings (all pass the loose filter). */
async function crmWithJobs(postings: Posting[]) {
  const t = createTestCrm();
  await t.crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
  t.http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard(postings) });
  await t.crm.sync();
  return t;
}

const label = (j: { title: string; location: string }) => `${j.title} @ ${j.location}`;

describe("Feed filters", () => {
  it("title include keywords keep jobs whose title contains any keyword, case-insensitively", async () => {
    const { crm } = await crmWithJobs([
      { title: "Backend Engineer", location: "Austin, TX" },
      { title: "Frontend Developer", location: "Austin, TX" },
      { title: "Site Reliability Engineer", location: "Austin, TX" },
    ]);

    const feed = await crm.listFeed({ include: ["backend", "FRONTEND"] });

    expect(feed.map((j) => j.title).sort()).toEqual(["Backend Engineer", "Frontend Developer"]);
  });

  it("title exclude keywords drop jobs whose title contains any keyword", async () => {
    const { crm } = await crmWithJobs([
      { title: "Senior Backend Engineer", location: "Austin, TX" },
      { title: "Staff Frontend Developer", location: "Austin, TX" },
      { title: "Backend Engineer", location: "Austin, TX" },
    ]);

    const feed = await crm.listFeed({ exclude: ["senior", "Staff"] });

    expect(feed.map((j) => j.title)).toEqual(["Backend Engineer"]);
  });

  describe("location", () => {
    const postings = [
      { title: "Backend Engineer", location: "Remote - US" },
      { title: "Backend Engineer", location: "Orlando, FL" },
      { title: "Backend Engineer", location: "Miami, FL" },
      { title: "Backend Engineer", location: "Tampa, Florida" },
      { title: "Backend Engineer", location: "Austin, TX" },
    ];

    it("Remote-US keeps remote jobs", async () => {
      const { crm } = await crmWithJobs(postings);
      expect((await crm.listFeed({ locations: ["remote-us"] })).map(label)).toEqual(["Backend Engineer @ Remote - US"]);
    });

    it("Orlando keeps Orlando jobs", async () => {
      const { crm } = await crmWithJobs(postings);
      expect((await crm.listFeed({ locations: ["orlando"] })).map(label)).toEqual(["Backend Engineer @ Orlando, FL"]);
    });

    it("Florida keeps every Florida job, Orlando included", async () => {
      const { crm } = await crmWithJobs(postings);
      expect((await crm.listFeed({ locations: ["florida"] })).map(label).sort()).toEqual([
        "Backend Engineer @ Miami, FL",
        "Backend Engineer @ Orlando, FL",
        "Backend Engineer @ Tampa, Florida",
      ]);
    });

    it("several locations keep jobs matching any of them", async () => {
      const { crm } = await crmWithJobs(postings);
      expect((await crm.listFeed({ locations: ["remote-us", "orlando"] })).map(label).sort()).toEqual([
        "Backend Engineer @ Orlando, FL",
        "Backend Engineer @ Remote - US",
      ]);
    });
  });

  it("posted within N days keeps jobs posted in the last N days by the Clock", async () => {
    const { crm, clock } = await crmWithJobs([
      { title: "Fresh Engineer", location: "Austin, TX", posted: "2026-12-20T12:00:00Z" },
      { title: "Week Old Engineer", location: "Austin, TX", posted: "2026-12-14T13:00:00Z" },
      { title: "Stale Engineer", location: "Austin, TX", posted: "2026-12-10T12:00:00Z" },
    ]);
    clock.set("2026-12-21T12:00:00Z");

    expect((await crm.listFeed({ postedWithinDays: 7 })).map((j) => j.title)).toEqual([
      "Fresh Engineer",
      "Week Old Engineer",
    ]);
    expect((await crm.listFeed({ postedWithinDays: 1 })).map((j) => j.title)).toEqual(["Fresh Engineer"]);
  });

  it("filters combine: a job must pass every filter", async () => {
    const { crm, clock } = await crmWithJobs([
      { title: "Backend Engineer", location: "Orlando, FL", posted: "2026-12-20T12:00:00Z" },
      { title: "Senior Backend Engineer", location: "Orlando, FL", posted: "2026-12-20T12:00:00Z" },
      { title: "Backend Engineer", location: "Austin, TX", posted: "2026-12-20T12:00:00Z" },
      { title: "Backend Engineer", location: "Remote - US", posted: "2026-11-01T12:00:00Z" },
      { title: "Frontend Engineer", location: "Remote - US", posted: "2026-12-20T12:00:00Z" },
    ]);
    clock.set("2026-12-21T12:00:00Z");

    const feed = await crm.listFeed({
      include: ["backend"],
      exclude: ["senior"],
      locations: ["florida", "remote-us"],
      postedWithinDays: 7,
    });

    expect(feed.map(label)).toEqual(["Backend Engineer @ Orlando, FL"]);
  });
});

describe("SavedViews", () => {
  it("saves a named filter set that can be listed, selected and deleted", async () => {
    const { crm } = await crmWithJobs([
      { title: "Backend Engineer", location: "Orlando, FL" },
      { title: "Backend Engineer", location: "Austin, TX" },
      { title: "Frontend Engineer", location: "Orlando, FL" },
    ]);

    const orlando = await crm.saveView("Orlando backend", { include: ["backend"], locations: ["orlando"] });
    await crm.saveView("Remote", { locations: ["remote-us"] });

    expect((await crm.listViews()).map((v) => v.name)).toEqual(["Orlando backend", "Remote"]);

    const selected = await crm.getView(orlando.id);
    expect(selected?.filters).toEqual({ include: ["backend"], locations: ["orlando"] });
    expect((await crm.listFeed(selected!.filters)).map(label)).toEqual(["Backend Engineer @ Orlando, FL"]);

    await crm.deleteView(orlando.id);
    expect((await crm.listViews()).map((v) => v.name)).toEqual(["Remote"]);
    expect(await crm.getView(orlando.id)).toBeNull();
  });

  it("saving under an existing name replaces that view's filters", async () => {
    const { crm } = createTestCrm();
    await crm.saveView("Mine", { include: ["backend"] });
    await crm.saveView("Mine", { include: ["frontend"] });

    const views = await crm.listViews();
    expect(views).toHaveLength(1);
    expect(views[0].filters).toEqual({ include: ["frontend"] });
  });
});

describe("new since last visit", () => {
  it("marks jobs first seen after the last Feed visit as new, and clears them once visited", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    const newJobs = async () => (await crm.listFeed()).filter((j) => j.isNew).map((j) => j.title).sort();

    clock.set("2026-12-20T08:00:00Z");
    http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard([{ title: "Backend Engineer", location: "Austin, TX" }]) });
    await crm.sync();
    expect(await newJobs()).toEqual(["Backend Engineer"]);

    clock.set("2026-12-20T09:00:00Z");
    await crm.recordFeedVisit();
    expect(await newJobs()).toEqual([]);

    clock.set("2026-12-21T08:00:00Z");
    http.respond(ACME_BOARD, {
      status: 200,
      body: greenhouseBoard([
        { title: "Backend Engineer", location: "Austin, TX" },
        { title: "Frontend Engineer", location: "Austin, TX" },
      ]),
    });
    await crm.sync();
    expect(await newJobs()).toEqual(["Frontend Engineer"]);

    clock.set("2026-12-21T09:00:00Z");
    await crm.recordFeedVisit();
    expect(await newJobs()).toEqual([]);
  });
});
