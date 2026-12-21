import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const COLLINFO = "https://index.commoncrawl.org/collinfo.json";
const NEWEST = "https://index.commoncrawl.org/CC-MAIN-2026-51-index";
const PATTERNS = ["boards.greenhouse.io/*", "job-boards.greenhouse.io/*", "jobs.lever.co/*", "jobs.ashbyhq.com/*"];

const numPagesUrl = (api: string, pattern: string) => `${api}?url=${pattern}&output=json&showNumPages=true`;
const pageUrl = (api: string, pattern: string, page: number) => `${api}?url=${pattern}&output=json&fl=url&page=${page}`;
const ashbyBoard = (slug: string) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`;
const greenhouseBoard = (slug: string) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`;
const EMPTY_ASHBY = { status: 200, body: '{"apiVersion":"1","jobs":[]}' };
const EMPTY_GREENHOUSE = { status: 200, body: '{"jobs":[],"meta":{"total":0}}' };
const NOT_FOUND_ASHBY = { status: 404, body: "Not Found" };
const NO_CAPTURES = { status: 404, body: '{"message": "No Captures found for: x"}' };
const FAST = { retryDelaysMs: [0, 0, 0] };

type Http = ReturnType<typeof createTestCrm>["http"];

/** Registers the CDX index list plus `pages` (fixture paths) per pattern; patterns not given have no captures. */
function cdx(http: Http, pages: Partial<Record<string, string[]>>, api = NEWEST) {
  http.replay(COLLINFO, "commoncrawl/collinfo.json");
  for (const pattern of PATTERNS) {
    const fixtures = pages[pattern];
    if (!fixtures) {
      http.respond(numPagesUrl(api, pattern), NO_CAPTURES);
      continue;
    }
    http.respond(numPagesUrl(api, pattern), {
      status: 200,
      body: JSON.stringify({ pages: fixtures.length, pageSize: 1, blocks: fixtures.length }),
    });
    fixtures.forEach((f, i) => http.replay(pageUrl(api, pattern, i), f));
  }
}

const slugs = (companies: Array<{ ats: string; slug: string }>) => companies.map((c) => `${c.ats}/${c.slug}`).sort();

describe("Common Crawl discovery", () => {
  it("inserts slugs from the newest index that pass the ATS check, as commoncrawl Companies", async () => {
    const { crm, http } = createTestCrm();
    cdx(http, { "jobs.ashbyhq.com/*": ["commoncrawl/ashby-page-0.ndjson"] });
    http.respond(ashbyBoard("1password"), EMPTY_ASHBY);
    http.respond(ashbyBoard("Abridge"), EMPTY_ASHBY);
    http.respond(ashbyBoard("Anthos Capital"), NOT_FOUND_ASHBY);
    http.respond(ashbyBoard("0g"), NOT_FOUND_ASHBY);

    const report = await crm.discoverCompanies(FAST);

    expect(report).toMatchObject({ index: "CC-MAIN-2026-51", complete: true });
    expect(slugs(report.inserted)).toEqual(["ashby/1password", "ashby/Abridge"]);
    expect(report.rejected).toBe(2);
    const companies = await crm.listCompanies();
    expect(companies.map((c) => [c.ats, c.slug, c.name, c.source])).toEqual(
      expect.arrayContaining([
        ["ashby", "1password", "1password", "commoncrawl"],
        ["ashby", "Abridge", "Abridge", "commoncrawl"],
      ]),
    );
    expect(companies).toHaveLength(2);
  });

  it("reads every CDX page of every pattern and skips boards that are already known", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Stripe", platform: "greenhouse", slug: "stripe" }]);
    cdx(http, {
      "boards.greenhouse.io/*": ["commoncrawl/greenhouse-page-0.ndjson", "commoncrawl/greenhouse-page-1.ndjson"],
      "job-boards.greenhouse.io/*": ["commoncrawl/job-boards-greenhouse-page-0.ndjson"],
      "jobs.lever.co/*": ["commoncrawl/lever-page-0.ndjson"],
    });
    for (const slug of ["notion", "figma", "vercel", "anthropic"]) http.respond(greenhouseBoard(slug), EMPTY_GREENHOUSE);

    const report = await crm.discoverCompanies(FAST);

    expect(slugs(report.inserted)).toEqual(["greenhouse/anthropic", "greenhouse/figma", "greenhouse/notion", "greenhouse/vercel"]);
    expect(report).toMatchObject({ complete: true, candidates: 5, known: 1, rejected: 0, pagesFailed: 0 });
    expect(http.requested.filter((u) => u.includes("stripe"))).toEqual([]);
    expect(slugs(await crm.listCompanies())).toEqual([
      "greenhouse/anthropic",
      "greenhouse/figma",
      "greenhouse/notion",
      "greenhouse/stripe",
      "greenhouse/vercel",
    ]);
  });

  it("records the index it processed and doesn't re-scan it, but scans the next index when it appears", async () => {
    const { crm, http } = createTestCrm();
    cdx(http, {});
    await crm.discoverCompanies(FAST);
    http.requested.length = 0;

    const again = await crm.discoverCompanies(FAST);
    expect(again).toMatchObject({ index: "CC-MAIN-2026-51", upToDate: true, inserted: [] });
    expect(http.requested).toEqual([COLLINFO]);

    const next = "https://index.commoncrawl.org/CC-MAIN-2027-04-index";
    cdx(http, { "jobs.ashbyhq.com/*": ["commoncrawl/ashby-page-0.ndjson"] }, next);
    http.respond(COLLINFO, {
      status: 200,
      body: JSON.stringify([{ id: "CC-MAIN-2027-04", name: "January 2027 Index", "cdx-api": next }]),
    });
    http.respond(ashbyBoard("1password"), EMPTY_ASHBY);

    const later = await crm.discoverCompanies(FAST);
    expect(later).toMatchObject({ index: "CC-MAIN-2027-04", upToDate: false, complete: true });
    expect(slugs(later.inserted)).toEqual(["ashby/1password"]);
  });

  it("retries CDX requests the index server fails with 5xx", async () => {
    const { crm, http } = createTestCrm();
    cdx(http, { "jobs.ashbyhq.com/*": ["commoncrawl/ashby-page-0.ndjson"] });
    const page = pageUrl(NEWEST, "jobs.ashbyhq.com/*", 0);
    http.respondOnce(page, { status: 504, body: "<html>504 Gateway Time-out</html>" });
    http.respondOnce(page, { status: 503, body: "Slow Down" });
    http.respond(ashbyBoard("1password"), EMPTY_ASHBY);

    const report = await crm.discoverCompanies(FAST);

    expect(report).toMatchObject({ complete: true, pagesFailed: 0 });
    expect(slugs(report.inserted)).toEqual(["ashby/1password"]);
  });

  it("keeps boards from pages it could read but leaves an index with failed pages unprocessed", async () => {
    const { crm, http } = createTestCrm();
    cdx(http, {
      "boards.greenhouse.io/*": ["commoncrawl/greenhouse-page-0.ndjson", "commoncrawl/greenhouse-page-1.ndjson"],
    });
    http.respond(pageUrl(NEWEST, "boards.greenhouse.io/*", 1), { status: 504, body: "<html>504 Gateway Time-out</html>" });
    for (const slug of ["notion", "figma", "stripe"]) http.respond(greenhouseBoard(slug), EMPTY_GREENHOUSE);

    const report = await crm.discoverCompanies(FAST);

    expect(report).toMatchObject({ index: "CC-MAIN-2026-51", complete: false, pagesFailed: 1 });
    expect(report.failedRequests).toEqual([pageUrl(NEWEST, "boards.greenhouse.io/*", 1)]);
    expect(slugs(report.inserted)).toEqual(["greenhouse/figma", "greenhouse/notion", "greenhouse/stripe"]);

    http.replay(pageUrl(NEWEST, "boards.greenhouse.io/*", 1), "commoncrawl/greenhouse-page-1.ndjson");
    http.respond(greenhouseBoard("vercel"), EMPTY_GREENHOUSE);
    const retry = await crm.discoverCompanies(FAST);
    expect(retry).toMatchObject({ upToDate: false, complete: true, known: 3 });
    expect(slugs(retry.inserted)).toEqual(["greenhouse/vercel"]);
  });

  it("reports an unreachable index list without recording anything", async () => {
    const { crm, http } = createTestCrm();
    http.respond(COLLINFO, { status: 503, body: "Service Unavailable" });

    const report = await crm.discoverCompanies(FAST);

    expect(report).toMatchObject({ index: null, complete: false, inserted: [] });
    expect(report.error).toMatch(/503/);
  });
});
