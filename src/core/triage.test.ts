import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";

describe("dismissing a Job", () => {
  it("keeps it hidden from the Feed even when a later sync returns it again", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");
    await crm.sync();
    const target = (await crm.listFeed()).find((j) => j.title === "Software Engineer - Full Stack")!;

    await crm.dismissJob(target.id);
    expect((await crm.listFeed()).map((j) => j.id)).not.toContain(target.id);

    clock.set("2026-12-22T07:00:00Z");
    await crm.sync();

    const titles = (await crm.listFeed()).map((j) => j.title).sort();
    expect(titles).toEqual(["Security Engineer", "Software Engineer - Application Platform"]);
  });
});

describe("blocking a Company", () => {
  it("hides all of its Jobs and stops polling its board", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([
      { name: "Figma", platform: "greenhouse", slug: "figma" },
      { name: "Acme", platform: "greenhouse", slug: "acme" },
    ]);
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");
    http.respond(ACME_BOARD, acmeBoard());
    await crm.sync();
    const figmaJob = (await crm.listFeed()).find((j) => j.company === "Figma")!;

    await crm.blockCompany(figmaJob.companyId);

    expect((await crm.listFeed()).map((j) => j.company)).toEqual(["Acme"]);
    http.requested.length = 0;
    await crm.sync();
    expect(http.requested).toEqual([ACME_BOARD]);
  });
});

describe("staffing-agency blocklist", () => {
  it("is kept in Settings and makes sync skip those Companies", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([
      { name: "Figma", platform: "greenhouse", slug: "figma" },
      { name: "Acme", platform: "greenhouse", slug: "acme" },
    ]);
    http.replay(FIGMA_BOARD, "greenhouse/figma.json");
    http.respond(ACME_BOARD, acmeBoard());

    await crm.setStaffingAgencyBlocklist(["Robert Half", "  acme "]);
    expect(await crm.getStaffingAgencyBlocklist()).toEqual(["Robert Half", "acme"]);

    await crm.sync();

    expect(http.requested).toEqual([FIGMA_BOARD]);
    expect(new Set((await crm.listFeed()).map((j) => j.company))).toEqual(new Set(["Figma"]));
  });

  it("ships a default list of well-known agencies that sync skips without any setup", async () => {
    const { crm, http } = createTestCrm();
    await crm.seedCompanies([
      { name: "Robert Half", platform: "greenhouse", slug: "roberthalf" },
      { name: "TEKsystems", platform: "lever", slug: "teksystems" },
      { name: "Acme", platform: "greenhouse", slug: "acme" },
    ]);
    http.respond(ACME_BOARD, acmeBoard());

    expect(await crm.getStaffingAgencyBlocklist()).toEqual(expect.arrayContaining(["Robert Half", "TEKsystems", "Insight Global"]));
    await crm.sync();

    expect(http.requested).toEqual([ACME_BOARD]);
  });

  it("can be cleared", async () => {
    const { crm } = createTestCrm();
    await crm.setStaffingAgencyBlocklist([]);
    expect(await crm.getStaffingAgencyBlocklist()).toEqual([]);
  });
});

const ACME_BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";

function acmeBoard() {
  return {
    status: 200,
    body: JSON.stringify({
      jobs: [
        {
          id: 1,
          title: "Backend Engineer",
          absolute_url: "https://boards.greenhouse.io/acme/jobs/1",
          location: { name: "Remote - US" },
          content: "&lt;p&gt;About the role&lt;/p&gt;",
          first_published: "2026-12-01T09:00:00-05:00",
          updated_at: "2026-12-01T09:00:00-05:00",
        },
      ],
      meta: { total: 1 },
    }),
  };
}
