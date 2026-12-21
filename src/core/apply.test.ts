import { describe, expect, it } from "vitest";
import { InvalidTransitionError } from "@/core/crm";
import { createTestCrm } from "@/test/harness";

const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";
const ROLE = "Software Engineer - Full Stack";
const PDF = "/resumes/Victor_Querecuto_Resume_Figma_Software_Engineer_Full_Stack.pdf";

/** A CRM with one saved, tailored Figma Application. */
async function crmWithTailoredApplication() {
  const t = createTestCrm();
  await t.crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
  t.http.replay(FIGMA_BOARD, "greenhouse/figma.json");
  await t.crm.sync();
  const job = (await t.crm.listFeed()).find((j) => j.title === ROLE)!;
  const application = await t.crm.saveJob(job.id);
  t.tailoring.result = { ok: true, pdfPath: PDF, gaps: [] };
  await (await t.crm.startTailoring(application.id)).finished;
  return { ...t, id: application.id, url: job.url };
}

describe("apply flow", () => {
  it("opens the posting URL and reveals the tailored PDF", async () => {
    const { crm, fs, id, url } = await crmWithTailoredApplication();

    await crm.apply(id);

    expect(fs.opened).toEqual([url]);
    expect(fs.revealed).toEqual([PDF]);
  });

  it("confirming moves the Application to Applied, stamped with the Clock time", async () => {
    const { crm, clock, id } = await crmWithTailoredApplication();
    await crm.apply(id);
    clock.set("2026-12-22T09:30:00Z");

    const done = await crm.confirmSubmitted(id);

    expect(done.status).toBe("Applied");
    expect(done.appliedAt).toEqual(new Date("2026-12-22T09:30:00Z"));
    expect(done.history.at(-1)).toEqual({ from: "Saved", to: "Applied", at: new Date("2026-12-22T09:30:00Z") });
  });

  it("declining (applying without confirming) leaves the status unchanged", async () => {
    const { crm, id } = await crmWithTailoredApplication();
    const before = await crm.getApplication(id);

    await crm.apply(id);

    const after = await crm.getApplication(id);
    expect(after!.status).toBe("Saved");
    expect(after!.appliedAt).toBeNull();
    expect(after!.history).toEqual(before!.history);
  });

  it("opens the posting without revealing anything when there is no tailored PDF", async () => {
    const t = createTestCrm();
    await t.crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
    t.http.replay(FIGMA_BOARD, "greenhouse/figma.json");
    await t.crm.sync();
    const job = (await t.crm.listFeed()).find((j) => j.title === ROLE)!;
    const { id } = await t.crm.saveJob(job.id);

    await t.crm.apply(id);

    expect(t.fs.opened).toEqual([job.url]);
    expect(t.fs.revealed).toEqual([]);
  });

  it("can't confirm an Application that is already past Applied", async () => {
    const { crm, id } = await crmWithTailoredApplication();
    await crm.changeStatus(id, "Interviewing");

    await expect(crm.confirmSubmitted(id)).rejects.toBeInstanceOf(InvalidTransitionError);
    expect((await crm.getApplication(id))!.status).toBe("Interviewing");
  });
});
