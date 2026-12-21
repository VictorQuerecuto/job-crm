import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const ACME_BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";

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

/** Syncs one board listing a Software Engineer posting at each location; returns the stored locations. */
async function storedLocations(locations: string[], t = createTestCrm()) {
  await t.crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
  t.http.respond(ACME_BOARD, {
    status: 200,
    body: greenhouseBoard(locations.map((location) => ({ title: "Software Engineer", location }))),
  });
  await t.crm.sync();
  return (await t.crm.listFeed()).map((j) => j.location).sort();
}

describe("loose filter: US locations", () => {
  it("drops non-US locations whose country code is also a US state code", async () => {
    expect(
      await storedLocations([
        "Berlin, DE",
        "Bangalore, IN",
        "Toronto, ON, CA",
        "Tel Aviv, IL",
        "Bogotá, CO",
        "Buenos Aires, AR",
        "Jakarta, ID",
      ]),
    ).toEqual([]);
  });

  it("drops bare Remote and Americas / Latin America without a US indication", async () => {
    expect(await storedLocations(["Remote", "Remote - Americas", "Latin America", "Remote, LATAM"])).toEqual([]);
  });

  it("keeps Americas and remote locations that also name the US", async () => {
    expect(await storedLocations(["Remote - US or Latin America", "Americas (US preferred)", "Remote, USA"])).toEqual(
      ["Americas (US preferred)", "Remote - US or Latin America", "Remote, USA"],
    );
  });

  it("keeps US cities with an ambiguous state code", async () => {
    const locations = ["Chicago, IL", "Denver, CO", "Indianapolis, IN", "Wilmington, DE", "Boise, ID", "San Francisco, CA"];
    expect(await storedLocations(locations)).toEqual([...locations].sort());
  });

  it("keeps full state names and major US cities written without a state", async () => {
    const locations = ["Austin, Texas", "Seattle, Washington", "San Francisco", "New York City", "Austin, TX 78701"];
    expect(await storedLocations(locations)).toEqual([...locations].sort());
  });

  it("keeps multi-location postings when any location is in the US", async () => {
    expect(await storedLocations(["London, UK; New York, NY", "Berlin, DE | Bangalore, IN"])).toEqual([
      "London, UK; New York, NY",
    ]);
  });
});

describe("loose filter config (a Setting)", () => {
  it("ships defaults", async () => {
    const { crm } = createTestCrm();

    const config = await crm.getLooseFilterConfig();

    expect(config.titleInclude).toEqual(expect.arrayContaining(["engineer", "developer"]));
    expect(config.titleExclude).toEqual(expect.arrayContaining(["recruiter", "sales"]));
    expect(config.extraLocations).toEqual([]);
  });

  it("decides what later syncs store", async () => {
    const t = createTestCrm();
    await t.crm.updateLooseFilterConfig({
      titleInclude: ["data scientist"],
      titleExclude: ["intern"],
      extraLocations: ["San Juan"],
    });
    await t.crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
    t.http.respond(ACME_BOARD, {
      status: 200,
      body: greenhouseBoard([
        { title: "Data Scientist", location: "San Juan, Puerto Rico" },
        { title: "Data Scientist Intern", location: "Austin, TX" },
        { title: "Software Engineer", location: "Austin, TX" },
      ]),
    });

    await t.crm.sync();

    expect((await t.crm.listFeed()).map((j) => `${j.title} @ ${j.location}`)).toEqual([
      "Data Scientist @ San Juan, Puerto Rico",
    ]);
  });

  it("cleans blank and duplicate entries", async () => {
    const { crm } = createTestCrm();

    const saved = await crm.updateLooseFilterConfig({ titleInclude: [" engineer ", "", "engineer", "SRE"] });

    expect(saved.titleInclude).toEqual(["engineer", "SRE"]);
    expect((await crm.getLooseFilterConfig()).titleInclude).toEqual(["engineer", "SRE"]);
  });
});

describe("Feed Remote-US filter", () => {
  it("keeps remote Jobs in the US and drops remote Jobs elsewhere", async () => {
    const { crm } = createTestCrm();
    const add = (title: string, location: string) =>
      crm.addManualJob({ company: "Bigcorp", title, url: `https://bigcorp.example/${title}`, description: "x", location, remote: true });
    await add("Remote US", "Remote - US");
    await add("Remote Canada", "Remote - Canada");
    await add("Remote nowhere", "");
    await add("Remote NYC", "New York, NY");

    const feed = await crm.listFeed({ locations: ["remote-us"] });

    expect(feed.map((j) => j.title).sort()).toEqual(["Remote NYC", "Remote US"]);
  });
});
