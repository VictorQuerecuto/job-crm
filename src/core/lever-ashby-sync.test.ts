import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const PALANTIR_BOARD = "https://api.lever.co/v0/postings/palantir?mode=json";
const RAMP_BOARD = "https://api.ashbyhq.com/posting-api/job-board/ramp";

describe("Lever sync", () => {
  it("stores only Jobs passing the loose filter and shows them in the Feed", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Palantir", platform: "lever", slug: "palantir" }]);
    http.replay(PALANTIR_BOARD, "lever/palantir.json");

    await crm.sync();

    const feed = (await crm.listFeed()).map((j) => `${j.title} @ ${j.location}`).sort();
    expect(feed).toEqual([
      "Backend Software Engineer - Application Development @ New York, NY",
      "Forward Deployed Infrastructure Engineer - US Government @ Honolulu, HI",
    ]);
  });

  it("stores the full posting: description sections, hosted URL and created date", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Palantir", platform: "lever", slug: "palantir" }]);
    http.replay(PALANTIR_BOARD, "lever/palantir.json");
    await crm.sync();

    const [listed] = (await crm.listFeed()).filter((j) => j.location === "New York, NY");
    const job = await crm.getJob(listed.id);

    expect(job).toMatchObject({
      company: "Palantir",
      title: "Backend Software Engineer - Application Development",
      url: "https://jobs.lever.co/palantir/ab7e3425-81d5-4705-a7b5-cd60c8a45cdb",
      postedAt: new Date("2024-03-11T21:04:42.166Z"),
      remote: false,
    });
    expect(job!.description).toContain("A World-Changing Company");
    expect(job!.description).toContain("Technologies We Use");
    expect(job!.description).toContain("Salary");
  });

  it("requests the board with the slug's case preserved", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "lever", slug: "AcmeCo" }]);
    http.respond("https://api.lever.co/v0/postings/AcmeCo?mode=json", { status: 200, body: "[]" });

    const { boards } = await crm.sync();

    expect(http.requested).toEqual(["https://api.lever.co/v0/postings/AcmeCo?mode=json"]);
    expect(boards[0]).toMatchObject({ ok: true, slug: "AcmeCo" });
  });

  it("re-sync upserts by ATS job id without duplicating rows", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "lever", slug: "acme" }]);
    const url = "https://api.lever.co/v0/postings/acme?mode=json";
    http.respond(url, { status: 200, body: leverBoard([{ id: "a1", text: "Backend Engineer" }]) });
    await crm.sync();
    http.respond(url, {
      status: 200,
      body: leverBoard([
        { id: "a1", text: "Senior Backend Engineer" },
        { id: "b2", text: "Frontend Engineer" },
      ]),
    });
    await crm.sync();

    expect((await crm.listFeed()).map((j) => j.title).sort()).toEqual(["Frontend Engineer", "Senior Backend Engineer"]);
  });

  it("marks remote-workplace postings as remote", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "lever", slug: "acme" }]);
    http.respond("https://api.lever.co/v0/postings/acme?mode=json", {
      status: 200,
      body: leverBoard([{ id: "a1", text: "Backend Engineer", workplaceType: "remote", location: "United States" }]),
    });
    await crm.sync();

    const [job] = await crm.listFeed();
    expect(job).toMatchObject({ location: "United States", remote: true });
  });
});

describe("Ashby sync", () => {
  it("stores only Jobs passing the loose filter and shows them in the Feed", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Ramp", platform: "ashby", slug: "ramp" }]);
    http.replay(RAMP_BOARD, "ashby/ramp.json");

    await crm.sync();

    const feed = (await crm.listFeed()).map((j) => j.title).sort();
    expect(feed).toEqual(["Senior Software Engineer, Product Foundations", "Software Engineer, Security, Cloud"]);
  });

  it("stores the full posting with secondary locations, job URL and published date", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Ramp", platform: "ashby", slug: "ramp" }]);
    http.replay(RAMP_BOARD, "ashby/ramp.json");
    await crm.sync();

    const [listed] = (await crm.listFeed()).filter((j) => j.title.startsWith("Senior"));
    const job = await crm.getJob(listed.id);
    expect(job).toMatchObject({
      company: "Ramp",
      location: "Remote (US)",
      remote: true,
      url: "https://jobs.ashbyhq.com/ramp/a9cb5fd3-1acb-474e-ab7c-b811eeb5b0c2",
      postedAt: new Date("2026-11-17T19:46:00.800Z"),
    });
    expect(job!.description.startsWith("<h1><strong>About Ramp</strong></h1>")).toBe(true);

    const [cloud] = (await crm.listFeed()).filter((j) => j.title === "Software Engineer, Security, Cloud");
    expect(cloud.location).toBe("New York, NY (HQ) • Remote (Canada) • Remote (US) • Miami, FL");
  });

  it("skips unlisted postings and upserts on re-sync without duplicating rows", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Acme", platform: "ashby", slug: "acme" }]);
    const url = "https://api.ashbyhq.com/posting-api/job-board/acme";
    http.respond(url, {
      status: 200,
      body: ashbyBoard([
        { id: "a1", title: "Backend Engineer" },
        { id: "h1", title: "Hidden Engineer", isListed: false },
      ]),
    });
    await crm.sync();
    http.respond(url, {
      status: 200,
      body: ashbyBoard([
        { id: "a1", title: "Staff Backend Engineer" },
        { id: "b2", title: "Frontend Engineer" },
      ]),
    });
    await crm.sync();

    expect((await crm.listFeed()).map((j) => j.title).sort()).toEqual(["Frontend Engineer", "Staff Backend Engineer"]);
  });
});

describe("board failures", () => {
  it("reports Lever and Ashby boards that fail without storing anything", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([
      { name: "Gone", platform: "lever", slug: "gone" },
      { name: "Broken", platform: "ashby", slug: "broken" },
    ]);
    http.respond("https://api.lever.co/v0/postings/gone?mode=json", { status: 404, body: '{"ok":false}' });
    http.respond("https://api.ashbyhq.com/posting-api/job-board/broken", { status: 200, body: "not json" });

    const { boards } = await crm.sync();

    expect(boards.map((b) => [b.slug, b.ok]).sort()).toEqual([
      ["broken", false],
      ["gone", false],
    ]);
    expect(await crm.listFeed()).toEqual([]);
  });
});

/** A Lever board response in the recorded shape (see fixtures/lever/palantir.json). */
function leverBoard(postings: Array<{ id: string; text: string; workplaceType?: string; location?: string }>) {
  return JSON.stringify(
    postings.map((p) => ({
      id: p.id,
      text: p.text,
      categories: { commitment: "Full-time", location: p.location ?? "New York, NY", team: "Eng", allLocations: [p.location ?? "New York, NY"] },
      createdAt: 1786469891368,
      country: "US",
      workplaceType: p.workplaceType ?? "hybrid",
      description: "<div>About the role</div>",
      descriptionPlain: "About the role",
      lists: [{ text: "What you'll do", content: "<li>Build things</li>" }],
      additional: "<div>Benefits</div>",
      additionalPlain: "Benefits",
      hostedUrl: `https://jobs.lever.co/acme/${p.id}`,
      applyUrl: `https://jobs.lever.co/acme/${p.id}/apply`,
    })),
  );
}

/** An Ashby board response in the recorded shape (see fixtures/ashby/ramp.json). */
function ashbyBoard(postings: Array<{ id: string; title: string; isListed?: boolean }>) {
  return JSON.stringify({
    apiVersion: "1",
    jobs: postings.map((p) => ({
      id: p.id,
      title: p.title,
      department: "Engineering",
      team: "Platform",
      employmentType: "FullTime",
      location: "New York, NY",
      secondaryLocations: [],
      publishedAt: "2026-12-01T09:00:00.000+00:00",
      isListed: p.isListed ?? true,
      isRemote: false,
      workplaceType: "Hybrid",
      jobUrl: `https://jobs.ashbyhq.com/acme/${p.id}`,
      applyUrl: `https://jobs.ashbyhq.com/acme/${p.id}/application`,
      descriptionHtml: "<p>About the role</p>",
      descriptionPlain: "About the role",
    })),
  });
}
