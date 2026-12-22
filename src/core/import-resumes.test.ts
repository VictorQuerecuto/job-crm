import { utimesSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

/** Writes a fake PDF into the temp Resumes folder with a given modification time. */
async function addResume(t: ReturnType<typeof createTestCrm>, name: string, modifiedAt: string) {
  await t.fs.writeText(`Resumes/${name}`, "%PDF-1.4 fake");
  const when = new Date(modifiedAt);
  utimesSync(join(t.fs.root, "Resumes", name), when, when);
}

describe("importing past tailored resumes", () => {
  it("turns each matching PDF into an Applied Application dated from the file's modification time", async () => {
    const t = createTestCrm();
    await addResume(t, "Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf", "2026-11-03T14:00:00Z");

    const report = await t.crm.importResumes("Resumes");

    expect(report.imported).toHaveLength(1);
    const app = await t.crm.getApplication(report.imported[0].applicationId);
    expect(app).toMatchObject({
      status: "Applied",
      company: "Stripe",
      title: "Senior Software Engineer",
      appliedAt: new Date("2026-11-03T14:00:00Z"),
      resumePdfPath: "Resumes/Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf",
    });
    expect(app!.history).toEqual([{ from: null, to: "Applied", at: new Date("2026-11-03T14:00:00Z") }]);
    const job = await t.crm.getJob(app!.jobId);
    expect(job).toMatchObject({ company: "Stripe", ats: "manual" });
  });

  it("keeps imported Jobs out of the Feed: they live on the board", async () => {
    const t = createTestCrm();
    await addResume(t, "Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf", "2026-11-03T14:00:00Z");

    await t.crm.importResumes("Resumes");

    expect(await t.crm.listFeed()).toEqual([]);
    expect((await t.crm.listBoard()).find((c) => c.status === "Applied")!.applications).toHaveLength(1);
  });

  it("Apply on an imported Application reveals the PDF but opens no empty posting URL", async () => {
    const t = createTestCrm();
    await addResume(t, "Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf", "2026-11-03T14:00:00Z");
    const { imported } = await t.crm.importResumes("Resumes");

    await t.crm.apply(imported[0].applicationId);

    expect(t.fs.opened).toEqual([]);
    expect(t.fs.revealed).toEqual(["Resumes/Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf"]);
  });

  it("creates nothing new when run again", async () => {
    const t = createTestCrm();
    await addResume(t, "Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf", "2026-11-03T14:00:00Z");
    await addResume(t, "Victor_Querecuto_Resume_Ramp_Backend_Engineer.pdf", "2026-11-10T09:00:00Z");
    await t.crm.importResumes("Resumes");

    await addResume(t, "Victor_Querecuto_Resume_Figma_Product_Engineer.pdf", "2026-12-01T09:00:00Z");
    const second = await t.crm.importResumes("Resumes");

    expect(second.imported.map((i) => i.company)).toEqual(["Figma"]);
    expect(second.alreadyImported).toBe(2);
    const cards = (await t.crm.listBoard()).flatMap((c) => c.applications);
    expect(cards.map((c) => c.company).sort()).toEqual(["Figma", "Ramp", "Stripe"]);
  });

  it("reports and skips files that don't match the naming pattern", async () => {
    const t = createTestCrm();
    await addResume(t, "Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf", "2026-11-03T14:00:00Z");
    await addResume(t, "Victor_Querecuto_Resume.pdf", "2026-10-01T09:00:00Z");
    await addResume(t, "cover-letter-stripe.pdf", "2026-10-01T09:00:00Z");
    await addResume(t, ".DS_Store", "2026-10-01T09:00:00Z");
    await addResume(t, "Victor_Querecuto_Resume_Ramp_Backend_Engineer.html", "2026-10-01T09:00:00Z");

    const report = await t.crm.importResumes("Resumes");

    expect(report.imported.map((i) => i.file)).toEqual(["Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf"]);
    expect(report.skipped.sort()).toEqual([
      "Victor_Querecuto_Resume.pdf",
      "Victor_Querecuto_Resume_Ramp_Backend_Engineer.html",
      "cover-letter-stripe.pdf",
    ]);
    const cards = (await t.crm.listBoard()).flatMap((c) => c.applications);
    expect(cards).toHaveLength(1);
  });
});
