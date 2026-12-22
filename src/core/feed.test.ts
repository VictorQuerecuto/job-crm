import { describe, expect, it } from "vitest";
import { feedFiltersToQuery, feedPageQuery } from "@/core/feed-filters";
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

  it("title keywords ignore case beyond ASCII", async () => {
    const { crm } = await crmWithJobs([
      { title: "INGÉNIEUR Backend", location: "Austin, TX" },
      { title: "Backend Engineer", location: "Austin, TX" },
    ]);

    expect((await crm.listFeed({ include: ["é"] })).map((j) => j.title)).toEqual(["INGÉNIEUR Backend"]);
    expect((await crm.listFeed({ exclude: ["ingénieur"] })).map((j) => j.title)).toEqual(["Backend Engineer"]);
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

  it("a saved first-seen instant comes back as the same instant", async () => {
    const { crm } = createTestCrm();
    const since = new Date("2026-12-01T12:00:00Z");
    const view = await crm.saveView("Since", { firstSeenSince: since, minFit: 50 });

    expect((await crm.getView(view.id))?.filters).toEqual({ firstSeenSince: since, minFit: 50 });
    expect((await crm.listViews())[0].filters).toEqual({ firstSeenSince: since, minFit: 50 });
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

describe("opening the Feed", () => {
  it("reads filters from the URL: comma-separated keywords, repeated locations, a day count", async () => {
    const { crm } = await crmWithJobs([
      { title: "Backend Engineer", location: "Orlando, FL" },
      { title: "Senior Backend Engineer", location: "Orlando, FL" },
      { title: "Platform Engineer", location: "Remote - US" },
      { title: "Frontend Engineer", location: "Orlando, FL" },
    ]);

    const feed = await crm.openFeed({ q: "backend, platform", not: "senior,staff ", loc: ["orlando", "remote-us"], days: "30" });

    expect(feed.filters).toEqual({
      include: ["backend", "platform"],
      exclude: ["senior", "staff"],
      locations: ["orlando", "remote-us"],
      postedWithinDays: 30,
    });
    expect(feed.jobs.map(label).sort()).toEqual(["Backend Engineer @ Orlando, FL", "Platform Engineer @ Remote - US"]);
  });

  it("ignores empty fields, unknown locations and non-positive day counts", async () => {
    const { crm } = createTestCrm();
    expect((await crm.openFeed({ q: " ", not: "", loc: "mars", days: "abc" })).filters).toEqual({});
    expect((await crm.openFeed(new URLSearchParams("days=0"))).filters).toEqual({});
  });

  it("round-trips filters through the query string links use", async () => {
    const { crm } = createTestCrm();
    const filters = { include: ["backend"], exclude: ["senior"], locations: ["florida" as const], postedWithinDays: 3 };

    expect(feedFiltersToQuery(filters)).toBe("q=backend&not=senior&loc=florida&days=3");
    expect((await crm.openFeed(new URLSearchParams(feedFiltersToQuery(filters)))).filters).toEqual(filters);
  });

  it("uses a selected SavedView's filters and lists every view", async () => {
    const { crm } = await crmWithJobs([
      { title: "Backend Engineer", location: "Orlando, FL" },
      { title: "Backend Engineer", location: "Austin, TX" },
    ]);
    const orlando = await crm.saveView("Orlando", { locations: ["orlando"] });
    await crm.saveView("Any", {});

    const feed = await crm.openFeed({ view: String(orlando.id), q: "ignored" });

    expect(feed.view?.name).toBe("Orlando");
    expect(feed.filters).toEqual({ locations: ["orlando"] });
    expect(feed.views.map((v) => v.name)).toEqual(["Any", "Orlando"]);
    expect(feed.jobs.map(label)).toEqual(["Backend Engineer @ Orlando, FL"]);
  });

  it("rescores first when the profile file changed", async () => {
    const t = await crmWithJobs([{ title: "iOS Engineer", location: "Austin, TX" }]);
    const before = (await t.crm.openFeed()).jobs[0]!.fitScore!;

    await t.fs.writeText("master-profile.md", "# Profile\n\n## Skills\n- Mobile: Swift, SwiftUI, iOS\n");

    expect((await t.crm.openFeed()).jobs[0]!.fitScore!).toBeGreaterThan(before);
  });

  it("marks jobs first seen after the previous visit as new, then counts the visit", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    const newJobs = (feed: { jobs: Array<{ title: string; isNew: boolean }> }) =>
      feed.jobs.filter((j) => j.isNew).map((j) => j.title).sort();

    clock.set("2026-12-20T08:00:00Z");
    http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard([{ title: "Backend Engineer", location: "Austin, TX" }]) });
    await crm.sync();
    clock.set("2026-12-20T09:00:00Z");
    const first = await crm.openFeed();
    expect(newJobs(first)).toEqual(["Backend Engineer"]);
    expect(first.newCount).toBe(1);
    expect(newJobs(await crm.openFeed())).toEqual([]);

    clock.set("2026-12-21T08:00:00Z");
    http.respond(ACME_BOARD, {
      status: 200,
      body: greenhouseBoard([
        { title: "Backend Engineer", location: "Austin, TX" },
        { title: "Frontend Engineer", location: "Austin, TX" },
      ]),
    });
    await crm.sync();
    clock.set("2026-12-21T09:00:00Z");
    expect(newJobs(await crm.openFeed())).toEqual(["Frontend Engineer"]);
    expect(newJobs(await crm.openFeed())).toEqual([]);
  });

  it("says how many days ago each job was posted, by the Clock", async () => {
    const { crm, clock } = await crmWithJobs([{ title: "Backend Engineer", location: "Austin, TX", posted: "2026-12-18T09:00:00Z" }]);
    clock.set("2026-12-21T12:00:00Z");

    expect((await crm.openFeed()).jobs[0]!.postedDaysAgo).toBe(3);
  });
});

describe("Feed filters in the database", () => {
  it("title keywords are literal text: % and _ are not wildcards", async () => {
    const { crm } = await crmWithJobs([
      { title: "Backend Engineer", location: "Austin, TX" },
      { title: "Back_end Engineer", location: "Austin, TX" },
      { title: "100% Remote Engineer", location: "Austin, TX" },
    ]);

    expect((await crm.listFeed({ include: ["_end"] })).map((j) => j.title)).toEqual(["Back_end Engineer"]);
    expect((await crm.listFeed({ include: ["0%"] })).map((j) => j.title)).toEqual(["100% Remote Engineer"]);
    expect((await crm.listFeed({ exclude: ["d_e"] })).map((j) => j.title).sort()).toEqual([
      "100% Remote Engineer",
      "Back_end Engineer",
      "Backend Engineer",
    ]);
  });

  it("posted within N days falls back to first seen when the ATS gave no posted date", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    const undated = (title: string, id: number) => ({
      id,
      title,
      absolute_url: `https://boards.greenhouse.io/acme/jobs/${id}`,
      location: { name: "Austin, TX" },
      content: "",
      first_published: null,
    });
    clock.set("2026-12-01T12:00:00Z");
    http.respond(ACME_BOARD, { status: 200, body: JSON.stringify({ jobs: [undated("Old Engineer", 1)] }) });
    await crm.sync();
    clock.set("2026-12-20T12:00:00Z");
    http.respond(ACME_BOARD, {
      status: 200,
      body: JSON.stringify({ jobs: [undated("Old Engineer", 1), undated("Fresh Engineer", 2)] }),
    });
    await crm.sync();
    clock.set("2026-12-21T12:00:00Z");

    expect((await crm.listFeed({ postedWithinDays: 7 })).map((j) => j.title)).toEqual(["Fresh Engineer"]);
  });

  it("selected locations combine with the other filters and keep Feed order", async () => {
    const { crm, clock } = await crmWithJobs([
      { title: "Backend Engineer", location: "Miami, FL", posted: "2026-12-18T12:00:00Z" },
      { title: "Backend Engineer", location: "Orlando, FL", posted: "2026-12-20T12:00:00Z" },
      { title: "Senior Backend Engineer", location: "Tampa, FL", posted: "2026-12-20T12:00:00Z" },
      { title: "Backend Engineer", location: "Austin, TX", posted: "2026-12-20T12:00:00Z" },
      { title: "Backend Engineer", location: "Jacksonville, FL", posted: "2026-12-19T12:00:00Z" },
    ]);
    clock.set("2026-12-21T12:00:00Z");

    const feed = await crm.listFeed({ locations: ["florida"], exclude: ["senior"], postedWithinDays: 7 });

    expect(feed.map(label)).toEqual([
      "Backend Engineer @ Orlando, FL",
      "Backend Engineer @ Jacksonville, FL",
      "Backend Engineer @ Miami, FL",
    ]);
  });
});

describe("Feed paging", () => {
  /** `n` Austin postings, each posted on a different hour so Feed order is newest first. */
  const manyPostings = (n: number, title = "Backend Engineer"): Posting[] =>
    Array.from({ length: n }, (_, i) => ({
      title: `${title} ${i}`,
      location: "Austin, TX",
      posted: new Date(Date.UTC(2026, 10, 1) + i * 3_600_000).toISOString(),
    }));

  it("shows the first 50 Jobs and says which of how many", async () => {
    const { crm } = await crmWithJobs(manyPostings(120));

    const feed = await crm.openFeed();

    expect(feed.jobs).toHaveLength(50);
    expect(feed.paging).toEqual({ page: 1, pageCount: 3, total: 120, from: 1, to: 50 });
  });

  it("steps through every matching Job exactly once, in Feed order, by the page in the URL", async () => {
    const { crm } = await crmWithJobs(manyPostings(120));
    const everyJob = (await crm.listFeed()).map((j) => j.id);

    const pages = [await crm.openFeed({ page: "1" }), await crm.openFeed({ page: "2" }), await crm.openFeed({ page: "3" })];

    expect(pages.flatMap((p) => p.jobs.map((j) => j.id))).toEqual(everyJob);
    expect(pages.map((p) => p.paging)).toEqual([
      { page: 1, pageCount: 3, total: 120, from: 1, to: 50 },
      { page: 2, pageCount: 3, total: 120, from: 51, to: 100 },
      { page: 3, pageCount: 3, total: 120, from: 101, to: 120 },
    ]);
  });

  it("steps through every Job matching a location filter exactly once, in Feed order", async () => {
    const { crm } = await crmWithJobs([
      ...manyPostings(30, "Austin Engineer"),
      ...manyPostings(120).map((p) => ({ ...p, location: "Orlando, FL" })),
    ]);
    const everyOrlandoJob = (await crm.listFeed({ locations: ["orlando"] })).map((j) => j.id);

    const pages = await Promise.all(["1", "2", "3"].map((page) => crm.openFeed({ loc: "orlando", page })));
    const shown = pages.flatMap((p) => p.jobs.map((j) => j.id));

    expect(everyOrlandoJob).toHaveLength(120);
    expect(shown).toEqual(everyOrlandoJob);
    expect(new Set(shown).size).toBe(120);
    expect(pages.map((p) => [p.paging.from, p.paging.to])).toEqual([
      [1, 50],
      [51, 100],
      [101, 120],
    ]);
  });

  it("with nothing matching, shows no Jobs on page 1 of 1, whatever page was asked for", async () => {
    const { crm } = await crmWithJobs(manyPostings(10));
    const empty = { page: 1, pageCount: 1, total: 0, from: 0, to: 0 };

    for (const query of [{ q: "designer" }, { q: "designer", page: "3" }, { loc: "orlando", page: "2" }]) {
      const feed = await crm.openFeed(query);
      expect(feed.jobs).toEqual([]);
      expect(feed.paging).toEqual(empty);
      expect(feed.newCount).toBe(0);
    }
  });

  it("counts new Jobs across every page, and only opening page 1 counts as a visit", async () => {
    const { crm, clock } = await crmWithJobs(manyPostings(120));
    clock.set("2026-12-22T09:00:00Z");

    const second = await crm.openFeed({ page: "2" });
    expect(second.newCount).toBe(120);
    expect(second.jobs.every((j) => j.isNew)).toBe(true);
    expect((await crm.openFeed({ page: "3" })).newCount).toBe(120);

    expect((await crm.openFeed({ page: "1" })).newCount).toBe(120);
    const afterVisit = await crm.openFeed({ page: "2" });
    expect(afterVisit.newCount).toBe(0);
    expect(afterVisit.jobs.some((j) => j.isNew)).toBe(false);
  });

  it("a later page that falls back to page 1 does not count as a visit", async () => {
    const { crm, clock } = await crmWithJobs(manyPostings(30));
    clock.set("2026-12-22T09:00:00Z");

    const clamped = await crm.openFeed({ page: "2" });
    expect(clamped.paging.page).toBe(1);
    expect((await crm.openFeed({ page: "2" })).newCount).toBe(30);

    await crm.openFeed({ page: "1" });
    expect((await crm.openFeed({ page: "2" })).newCount).toBe(0);
  });

  it("counts only new Jobs matching the filters, location filters included", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    const orlando = (n: number, from: number) =>
      Array.from({ length: n }, (_, i) => ({ title: `Backend Engineer ${from + i}`, location: "Orlando, FL" }));
    clock.set("2026-12-20T08:00:00Z");
    http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard(orlando(60, 0)) });
    await crm.sync();
    await crm.openFeed();

    clock.set("2026-12-21T08:00:00Z");
    http.respond(ACME_BOARD, {
      status: 200,
      body: greenhouseBoard([...orlando(60, 0), ...orlando(55, 60), { title: "Backend Engineer X", location: "Austin, TX" }]),
    });
    await crm.sync();

    expect((await crm.openFeed({ loc: "orlando", page: "3" })).newCount).toBe(55);
  });

  it("carries the page across a SavedView and URL filters", async () => {
    const { crm } = await crmWithJobs([
      ...manyPostings(60).map((p) => ({ ...p, location: "Orlando, FL" })),
      ...manyPostings(60, "Frontend Engineer"),
    ]);
    const orlando = await crm.saveView("Orlando", { locations: ["orlando"] });
    const open = (query: string) => crm.openFeed(new URLSearchParams(query));

    const viewPage = await open(feedPageQuery({ view: orlando, filters: orlando.filters }, 2));
    expect(viewPage.view?.name).toBe("Orlando");
    expect(viewPage.paging).toEqual({ page: 2, pageCount: 2, total: 60, from: 51, to: 60 });
    expect(viewPage.jobs.every((j) => j.location === "Orlando, FL")).toBe(true);

    const filtered = await open(feedPageQuery({ view: null, filters: { include: ["frontend"] } }, 2));
    expect(filtered.filters).toEqual({ include: ["frontend"] });
    expect(filtered.paging).toEqual({ page: 2, pageCount: 2, total: 60, from: 51, to: 60 });
    expect(filtered.jobs.every((j) => j.title.startsWith("Frontend"))).toBe(true);
  });

  it("changing a filter goes back to page 1", async () => {
    const { crm } = await crmWithJobs(manyPostings(120));
    const onPage2 = await crm.openFeed(new URLSearchParams(feedPageQuery({ view: null, filters: {} }, 2)));

    const changed = { ...onPage2.filters, include: ["backend"] };

    expect((await crm.openFeed(new URLSearchParams(feedFiltersToQuery(changed)))).paging.page).toBe(1);
    expect(feedPageQuery({ view: null, filters: changed }, 1)).toBe("q=backend");
  });

  it("after dismissing or saving a Job, the same page shows the rest, and a page past the end shows the last page", async () => {
    const { crm } = await crmWithJobs(manyPostings(101));
    const page2 = await crm.openFeed({ page: "2" });
    const [last] = (await crm.openFeed({ page: "3" })).jobs;
    const [dismissed, saved, ...rest] = page2.jobs;

    await crm.dismissJob(dismissed.id);
    await crm.saveJob(saved.id);
    const after = await crm.openFeed({ page: "2" });

    expect(after.paging).toEqual({ page: 2, pageCount: 2, total: 99, from: 51, to: 99 });
    expect(after.jobs.map((j) => j.id)).toEqual([...rest, last].map((j) => j.id));
    expect((await crm.openFeed({ page: "3" })).paging).toEqual(after.paging);
  });

  it("puts Jobs with no posted date after dated ones of the same fit", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    const posting = (id: number, posted: string | null) => ({
      id,
      title: "Backend Engineer",
      absolute_url: `https://boards.greenhouse.io/acme/jobs/${id}`,
      location: { name: "Austin, TX" },
      content: "",
      first_published: posted,
    });
    http.respond(ACME_BOARD, {
      status: 200,
      body: JSON.stringify({ jobs: [posting(1, null), posting(2, "2026-12-01T09:00:00Z"), posting(3, "2026-12-10T09:00:00Z")] }),
    });
    await crm.sync();

    const feed = await crm.openFeed();

    expect(feed.jobs.map((j) => j.postedAt?.toISOString() ?? null)).toEqual([
      "2026-12-10T09:00:00.000Z",
      "2026-12-01T09:00:00.000Z",
      null,
    ]);
  });
});
