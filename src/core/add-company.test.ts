import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";
const PALANTIR_BOARD = "https://api.lever.co/v0/postings/palantir?mode=json";
const RAMP_BOARD = "https://api.ashbyhq.com/posting-api/job-board/ramp";

describe("add Company from a pasted URL", () => {
  it.each([
    ["a Greenhouse posting", "https://boards.greenhouse.io/Figma/jobs/5551234004?gh_jid=5551234004", "greenhouse", "figma", "Figma"],
    ["a Lever posting", "https://jobs.lever.co/palantir/ab7e3425-81d5-4705-a7b5-cd60c8a45cdb", "lever", "palantir", "Palantir"],
    ["an Ashby board without a scheme", "jobs.ashbyhq.com/ramp", "ashby", "ramp", "Ramp"],
  ])("detects the ATS and slug from %s, checks it and adds a manual Company", async (_, url, ats, slug, name) => {
    const { crm, http } = createTestCrm();
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");
    http.replay(PALANTIR_BOARD, "lever/palantir.json");
    http.replay(RAMP_BOARD, "ashby/ramp.json");

    const result = await crm.addCompanyFromUrl(url);

    expect(result).toMatchObject({ ok: true, created: true, company: { ats, slug, name } });
    expect((await crm.listCompanies()).map((c) => [c.ats, c.slug, c.source])).toEqual([[ats, slug, "manual"]]);
  });

  it("finds a Greenhouse board embedded in a company careers page", async () => {
    const { crm, http } = createTestCrm();
    http.replay("https://www.figma.com/careers", "careers/greenhouse-embed.html");
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");

    const result = await crm.addCompanyFromUrl("https://www.figma.com/careers");

    expect(result).toMatchObject({ ok: true, created: true, company: { ats: "greenhouse", slug: "figma" } });
  });

  it("returns the existing Company for a board that's already known, without re-checking it", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([{ name: "Ramp", platform: "ashby", slug: "ramp" }]);

    const result = await crm.addCompanyFromUrl("https://jobs.ashbyhq.com/Ramp/a9cb5fd3-1acb-474e-ab7c-b811eeb5b0c2");

    expect(result).toMatchObject({ ok: true, created: false, company: { ats: "ashby", slug: "ramp", name: "Ramp" } });
    expect(http.requested).toEqual([]);
    expect(await crm.listCompanies()).toHaveLength(1);
  });

  it("adds nothing when the board fails the ATS check", async () => {
    const { crm, http } = createTestCrm();
    http.respond("https://api.lever.co/v0/postings/nosuchco?mode=json", {
      status: 404,
      body: '{"ok":false,"error":"Document not found"}',
    });

    const result = await crm.addCompanyFromUrl("https://jobs.lever.co/nosuchco");

    expect(result).toMatchObject({ ok: false });
    expect(await crm.listCompanies()).toEqual([]);
  });

  it("explains when a page has no supported job board", async () => {
    const { crm, http } = createTestCrm();
    http.replay("https://example.com/careers", "careers/no-board.html");

    const result = await crm.addCompanyFromUrl("https://example.com/careers");

    expect(result).toEqual({ ok: false, error: "No Greenhouse, Lever or Ashby job board found at that URL." });
    expect(await crm.listCompanies()).toEqual([]);
  });
});
