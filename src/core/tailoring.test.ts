import { describe, expect, it } from "vitest";
import { InvalidTransitionError } from "@/core/crm";
import { createTestCrm } from "@/test/harness";

const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";
const ROLE = "Software Engineer - Full Stack";

/** A CRM with one saved Figma Application. */
async function crmWithApplication() {
  const t = createTestCrm();
  await t.crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
  t.http.replay(FIGMA_BOARD, "greenhouse/figma.json");
  await t.crm.sync();
  const job = (await t.crm.listFeed()).find((j) => j.title === ROLE)!;
  const application = await t.crm.saveJob(job.id);
  return { ...t, id: application.id, jobId: job.id };
}

describe("tailoring", () => {
  it("moves the Application to Tailoring, then links the PDF and gaps and returns it to Saved", async () => {
    const { crm, tailoring, id, jobId } = await crmWithApplication();
    tailoring.result = {
      ok: true,
      pdfPath: "/resumes/Victor_Querecuto_Resume_Figma_Software_Engineer_Full_Stack.pdf",
      gaps: ["Kafka", "Go"],
    };

    const { application, finished } = await crm.startTailoring(id);
    expect(application.status).toBe("Tailoring");

    const done = await finished;
    expect(done).toMatchObject({
      status: "Saved",
      resumePdfPath: "/resumes/Victor_Querecuto_Resume_Figma_Software_Engineer_Full_Stack.pdf",
      gaps: ["Kafka", "Go"],
      tailoringError: null,
    });
    expect(done.history.map((h) => h.to)).toEqual(["Saved", "Tailoring", "Saved"]);
    const job = await crm.getJob(jobId);
    expect(tailoring.requests).toEqual([
      // The provider gets the description exactly as stored at sync time (not the sanitized display copy).
      { company: "Figma", title: ROLE, url: job!.url, description: expect.stringMatching(/^<div class="content-intro"><p>Figma is growing our team/) },
    ]);
  });

  it("returns the Application to Saved with the error when the provider fails", async () => {
    const { crm, tailoring, id } = await crmWithApplication();
    tailoring.result = { ok: false, error: "claude exited with code 1" };

    const done = await (await crm.startTailoring(id)).finished;

    expect(done).toMatchObject({ status: "Saved", resumePdfPath: null, gaps: [], tailoringError: "claude exited with code 1" });
  });

  it("treats a provider that throws as a failure", async () => {
    const { crm, tailoring, id } = await crmWithApplication();
    tailoring.throws = new Error("spawn claude ENOENT");

    const done = await (await crm.startTailoring(id)).finished;

    expect(done).toMatchObject({ status: "Saved", tailoringError: "spawn claude ENOENT" });
  });

  it("can be re-run: a later success clears the error and replaces the PDF and gaps", async () => {
    const { crm, tailoring, id } = await crmWithApplication();
    tailoring.result = { ok: true, pdfPath: "/resumes/first.pdf", gaps: ["Kafka"] };
    await (await crm.startTailoring(id)).finished;
    tailoring.result = { ok: false, error: "timed out" };
    const failed = await (await crm.startTailoring(id)).finished;
    expect(failed).toMatchObject({ resumePdfPath: "/resumes/first.pdf", gaps: ["Kafka"], tailoringError: "timed out" });

    tailoring.result = { ok: true, pdfPath: "/resumes/second.pdf", gaps: [] };
    const done = await (await crm.startTailoring(id)).finished;

    expect(done).toMatchObject({ status: "Saved", resumePdfPath: "/resumes/second.pdf", gaps: [], tailoringError: null });
  });

  it("only starts from Saved", async () => {
    const { crm, tailoring, id } = await crmWithApplication();
    await crm.changeStatus(id, "Applied");

    await expect(crm.startTailoring(id)).rejects.toThrow(InvalidTransitionError);
    expect(tailoring.requests).toEqual([]);
  });

  it("still links the PDF, without changing status, if the user moved the Application on mid-run", async () => {
    const { crm, tailoring, id } = await crmWithApplication();
    tailoring.result = { ok: true, pdfPath: "/resumes/late.pdf", gaps: [] };
    const release = tailoring.hold();
    const { finished } = await crm.startTailoring(id);
    await crm.changeStatus(id, "Applied");

    release();
    const done = await finished;

    expect(done).toMatchObject({ status: "Applied", resumePdfPath: "/resumes/late.pdf" });
    expect(done.history.map((h) => h.to)).toEqual(["Saved", "Tailoring", "Applied"]);
  });
});

describe("manual bridge", () => {
  const PDF = "Victor_Querecuto_Resume_Figma_Software_Engineer_Full_Stack.pdf";

  /** A saved Figma Application whose tailoring run started at 12:00 and failed. */
  async function failedTailoring() {
    const t = await crmWithApplication();
    t.clock.set("2026-12-21T12:00:00Z");
    t.tailoring.result = { ok: false, error: "not logged in" };
    await (await t.crm.startTailoring(t.id)).finished;
    return t;
  }

  it("offers a ready-made prompt naming the skill, the posting and the expected file name", async () => {
    const { crm, id, jobId } = await failedTailoring();
    const job = await crm.getJob(jobId);

    const prompt = await crm.manualTailoringPrompt(id);

    expect(prompt).toContain("tailor-resume");
    expect(prompt).toContain(job!.url);
    expect(prompt).toContain("Victor_Querecuto_Resume_Figma_");
  });

  it("links a new PDF matching the Company in the Resumes folder", async () => {
    const { crm, fs, id } = await failedTailoring();
    await fs.writeFileAt(`Resumes/${PDF}`, "%PDF", "2026-12-21T12:05:00Z");

    const result = await crm.linkResumeFromFolder(id);

    expect(result.linked).toBe(`Resumes/${PDF}`);
    expect(result.application).toMatchObject({ status: "Saved", resumePdfPath: `Resumes/${PDF}`, tailoringError: null });
    expect((await crm.getApplication(id))!.resumePdfPath).toBe(`Resumes/${PDF}`);
  });

  it("ignores PDFs from before the tailoring run and other Companies' PDFs", async () => {
    const { crm, fs, id } = await failedTailoring();
    await fs.writeFileAt(`Resumes/${PDF}`, "%PDF", "2026-11-01T09:00:00Z");
    await fs.writeFileAt("Resumes/Victor_Querecuto_Resume_Disney_SWE.pdf", "%PDF", "2026-12-21T12:05:00Z");
    await fs.writeFileAt("Resumes/Victor_Querecuto_Resume_Figma_notes.txt", "", "2026-12-21T12:05:00Z");

    const result = await crm.linkResumeFromFolder(id);

    expect(result.linked).toBeNull();
    expect(result.application).toMatchObject({ resumePdfPath: null, tailoringError: "not logged in" });
  });

  it("picks the newest match when several are new", async () => {
    const { crm, fs, id } = await failedTailoring();
    await fs.writeFileAt("Resumes/Victor_Querecuto_Resume_Figma_SWE.pdf", "%PDF", "2026-12-21T12:05:00Z");
    await fs.writeFileAt("Resumes/Victor_Querecuto_Resume_Figma_Full_Stack_SWE.pdf", "%PDF", "2026-12-21T12:09:00Z");

    const result = await crm.linkResumeFromFolder(id);

    expect(result.linked).toBe("Resumes/Victor_Querecuto_Resume_Figma_Full_Stack_SWE.pdf");
  });

  it("finds nothing when the Resumes folder doesn't exist yet", async () => {
    const { crm, id } = await failedTailoring();
    expect((await crm.linkResumeFromFolder(id)).linked).toBeNull();
  });
});
