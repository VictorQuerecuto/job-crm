import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const WORKDAY_URL = "https://bigcorp.wd5.myworkdayjobs.com/en-US/careers/job/Miami-FL/Software-Engineer_R12345";

describe("+ Add job", () => {
  it("creates a Job under a manual Company from a pasted URL and description", async () => {
    const { crm, clock } = createTestCrm();
    clock.set("2026-12-21T15:00:00Z");

    const { id } = await crm.addManualJob({
      company: "Bigcorp",
      title: "Software Engineer",
      url: WORKDAY_URL,
      description: "Build things at Bigcorp.\n\nRequirements: TypeScript.",
    });

    expect(await crm.getJob(id)).toMatchObject({
      company: "Bigcorp",
      ats: "manual",
      title: "Software Engineer",
      url: WORKDAY_URL,
      description: "Build things at Bigcorp.\n\nRequirements: TypeScript.",
      firstSeenAt: new Date("2026-12-21T15:00:00Z"),
      state: "open",
    });
    expect((await crm.listFeed()).map((j) => j.id)).toEqual([id]);
  });

  it("is never fetched or marked closed by sync", async () => {
    const { crm, http, clock } = createTestCrm();
    await crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
    http.replay("https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true", "greenhouse/figma.json");
    const { id } = await crm.addManualJob({
      company: "Bigcorp",
      title: "Software Engineer",
      url: WORKDAY_URL,
      description: "Build things at Bigcorp.",
    });

    await crm.sync();
    clock.set("2026-12-29T07:00:00Z");
    await crm.sync();

    expect(http.requested.every((url) => url.includes("greenhouse"))).toBe(true);
    expect(await crm.getJob(id)).toMatchObject({ state: "open" });
    expect((await crm.listFeed()).some((j) => j.id === id)).toBe(true);
  });

  it("files several pasted Jobs from one employer under a single manual Company", async () => {
    const { crm } = createTestCrm();
    const a = await crm.addManualJob({ company: "Bigcorp", title: "Backend Engineer", url: `${WORKDAY_URL}-a`, description: "A" });
    const b = await crm.addManualJob({ company: " bigcorp ", title: "Frontend Engineer", url: `${WORKDAY_URL}-b`, description: "B" });

    expect((await crm.getJob(b.id))!.company).toBe("Bigcorp");
    expect(a.id).not.toBe(b.id);
  });

  it("updates rather than duplicates when the same URL is pasted twice", async () => {
    const { crm } = createTestCrm();
    await crm.addManualJob({ company: "Bigcorp", title: "Engineer", url: WORKDAY_URL, description: "old" });
    const { id } = await crm.addManualJob({ company: "Bigcorp", title: "Engineer II", url: WORKDAY_URL, description: "new" });

    const feed = await crm.listFeed();
    expect(feed.map((j) => j.title)).toEqual(["Engineer II"]);
    expect((await crm.getJob(id))!.description).toBe("new");
  });

  it("rejects a paste missing its URL or description", async () => {
    const { crm } = createTestCrm();
    await expect(crm.addManualJob({ company: "Bigcorp", title: "Engineer", url: " ", description: "x" })).rejects.toThrow();
    await expect(crm.addManualJob({ company: "Bigcorp", title: "Engineer", url: WORKDAY_URL, description: "" })).rejects.toThrow();
    expect(await crm.listFeed()).toEqual([]);
  });
});
