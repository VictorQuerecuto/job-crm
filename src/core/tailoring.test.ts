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
      { company: "Figma", title: ROLE, url: job!.url, description: job!.description },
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
});
