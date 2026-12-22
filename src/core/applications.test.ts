import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { InvalidTransitionError } from "@/core/crm";
import type { ApplicationStatus } from "@/core/status";
import { createTestCrm } from "@/test/harness";

const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";
const FIXTURES = join(import.meta.dirname, "..", "test", "fixtures");

/** A CRM with Figma's recorded board synced, plus a lookup of Job ids by title. */
async function crmWithJobs() {
  const t = createTestCrm();
  await t.crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
  t.http.replay(FIGMA_BOARD, "greenhouse/figma.json");
  await t.crm.sync();
  const feed = await t.crm.listFeed();
  const jobId = (title: string) => feed.find((j) => j.title === title)!.id;
  return { ...t, jobId };
}

describe("saving a Job", () => {
  it("creates exactly one Application in Saved, however often it's saved", async () => {
    const { crm, jobId } = await crmWithJobs();
    const id = jobId("Software Engineer - Full Stack");

    const first = await crm.saveJob(id);
    const second = await crm.saveJob(id);

    expect(second.id).toBe(first.id);
    const board = await crm.listBoard();
    const cards = board.flatMap((column) => column.applications);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ status: "Saved", company: "Figma", title: "Software Engineer - Full Stack" });
  });
});

describe("a saved Job", () => {
  it("leaves the Feed and lives on the board", async () => {
    const { crm, jobId } = await crmWithJobs();
    const id = jobId("Software Engineer - Full Stack");

    await crm.saveJob(id);

    expect((await crm.listFeed()).map((j) => j.id)).not.toContain(id);
    expect((await crm.listBoard()).flatMap((c) => c.applications).map((a) => a.jobId)).toEqual([id]);
  });
});

describe("changing status", () => {
  it("sets applied-at from the Clock on any move to Applied", async () => {
    const { crm, clock, jobId } = await crmWithJobs();
    const { id } = await crm.saveJob(jobId("Software Engineer - Full Stack"));

    clock.set("2026-12-22T09:30:00Z");
    await crm.changeStatus(id, "Applied");

    expect((await crm.getApplication(id))!.appliedAt).toEqual(new Date("2026-12-22T09:30:00Z"));
  });

  it("never moves to Tailoring; only the Tailor action does", async () => {
    const { crm, jobId } = await crmWithJobs();
    const { id } = await crm.saveJob(jobId("Software Engineer - Full Stack"));

    await expect(crm.changeStatus(id, "Tailoring")).rejects.toBeInstanceOf(InvalidTransitionError);
    expect((await crm.getApplication(id))!.status).toBe("Saved");
  });

  it("moves the Application and records each StatusChange at the Clock time", async () => {
    const { crm, clock, jobId } = await crmWithJobs();
    clock.set("2026-12-21T12:00:00Z");
    const { id } = await crm.saveJob(jobId("Software Engineer - Full Stack"));

    clock.set("2026-12-22T09:30:00Z");
    await crm.changeStatus(id, "Applied");
    clock.set("2026-12-29T15:00:00Z");
    await crm.changeStatus(id, "Interviewing");

    const detail = await crm.getApplication(id);
    expect(detail!.status).toBe("Interviewing");
    expect(detail!.history).toEqual([
      { from: null, to: "Saved", at: new Date("2026-12-21T12:00:00Z") },
      { from: "Saved", to: "Applied", at: new Date("2026-12-22T09:30:00Z") },
      { from: "Applied", to: "Interviewing", at: new Date("2026-12-29T15:00:00Z") },
    ]);
    const board = await crm.listBoard();
    expect(board.find((c) => c.status === "Interviewing")!.applications.map((a) => a.id)).toEqual([id]);
    expect(board.find((c) => c.status === "Saved")!.applications).toEqual([]);
  });
});

describe("status machine", () => {
  /** Saves a fresh Application and walks it through `path` (each step must be valid). Tailoring is entered by the Tailor action, left running. */
  async function applicationAt(path: ApplicationStatus[]) {
    const t = await crmWithJobs();
    const { id } = await t.crm.saveJob(t.jobId("Software Engineer - Full Stack"));
    for (const status of path) {
      if (status === "Tailoring") {
        t.tailoring.hold();
        await t.crm.startTailoring(id);
      } else {
        await t.crm.changeStatus(id, status);
      }
    }
    return { ...t, id };
  }

  it.each<[string, ApplicationStatus[], ApplicationStatus]>([
    ["steps forward", ["Tailoring"], "Applied"],
    ["skips forward", [], "Offer"],
    ["goes back from Tailoring to Saved", ["Tailoring"], "Saved"],
    ["is rejected from any open status", ["Applied", "Recruiter Screen"], "Rejected"],
    ["is withdrawn from Saved", [], "Withdrawn"],
    ["is ghosted after Applied", ["Applied"], "Ghosted"],
    ["reaches Accepted from Offer", ["Offer"], "Accepted"],
  ])("allows a move that %s", async (_, path, to) => {
    const { crm, id } = await applicationAt(path);
    await crm.changeStatus(id, to);
    expect((await crm.getApplication(id))!.status).toBe(to);
  });

  it.each<[string, ApplicationStatus[], ApplicationStatus]>([
    ["goes backward from Applied", ["Applied"], "Saved"],
    ["goes backward from Interviewing", ["Interviewing"], "Applied"],
    ["leaves Accepted", ["Offer", "Accepted"], "Rejected"],
    ["leaves Rejected", ["Rejected"], "Applied"],
    ["leaves Withdrawn", ["Withdrawn"], "Saved"],
    ["leaves Ghosted", ["Applied", "Ghosted"], "Interviewing"],
    ["stays put", ["Applied"], "Applied"],
  ])("rejects a move that %s and records nothing", async (_, path, to) => {
    const { crm, id } = await applicationAt(path);
    const before = await crm.getApplication(id);

    await expect(crm.changeStatus(id, to)).rejects.toThrow(InvalidTransitionError);

    expect(await crm.getApplication(id)).toEqual(before);
  });
});

describe("closed Job", () => {
  it("shows on its Application once the posting leaves the board", async () => {
    const { crm, http, jobId } = await crmWithJobs();
    const { id } = await crm.saveJob(jobId("Software Engineer - Full Stack"));
    expect((await crm.getApplication(id))!.jobState).toBe("open");

    const board = JSON.parse(readFileSync(join(FIXTURES, "greenhouse/figma.json"), "utf8"));
    board.jobs = board.jobs.filter((j: { title: string }) => j.title !== "Software Engineer - Full Stack");
    http.respond(FIGMA_BOARD, { status: 200, body: JSON.stringify(board) });
    await crm.sync();

    expect((await crm.getApplication(id))!.jobState).toBe("closed");
    const [card] = (await crm.listBoard()).flatMap((c) => c.applications);
    expect(card.jobState).toBe("closed");
  });
});
