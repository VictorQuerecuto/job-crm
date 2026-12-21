import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const FIGMA_BOARD = "https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true";

/** A CRM with Figma's recorded board synced and one Job saved as an Application. */
async function crmWithApplication() {
  const t = createTestCrm();
  await t.crm.seedCompanies([{ name: "Figma", platform: "greenhouse", slug: "figma" }]);
  t.http.replay(FIGMA_BOARD, "greenhouse/figma.json");
  await t.crm.sync();
  const feed = await t.crm.listFeed();
  const jobId = (title: string) => feed.find((j) => j.title === title)!.id;
  const { id } = await t.crm.saveJob(jobId("Software Engineer - Full Stack"));
  return { ...t, jobId, applicationId: id };
}

describe("notes", () => {
  it("appear on the Application timeline oldest first, stamped with the Clock time", async () => {
    const { crm, clock, applicationId } = await crmWithApplication();

    clock.set("2026-12-22T09:00:00Z");
    await crm.addNote(applicationId, "Referred by Sam");
    clock.set("2026-12-23T16:45:00Z");
    await crm.addNote(applicationId, "  Recruiter replied, call on Friday  ");

    const detail = await crm.getApplication(applicationId);
    expect(detail!.notes.map(({ body, at }) => ({ body, at }))).toEqual([
      { body: "Referred by Sam", at: new Date("2026-12-22T09:00:00Z") },
      { body: "Recruiter replied, call on Friday", at: new Date("2026-12-23T16:45:00Z") },
    ]);
  });
});

describe("contacts", () => {
  it("can be created, linked to Applications and unlinked again", async () => {
    const { crm, jobId, applicationId } = await crmWithApplication();
    const other = await crm.saveJob(jobId("Software Engineer - Application Platform"));

    const sam = await crm.createContact({
      name: "Sam Rivera",
      role: "Engineering Manager",
      email: "sam@figma.com",
      linkedin: "https://www.linkedin.com/in/samrivera",
      company: "Figma",
    });
    const alex = await crm.createContact({ name: "Alex Chen" });

    await crm.linkContact(applicationId, sam.id);
    await crm.linkContact(applicationId, sam.id);
    await crm.linkContact(applicationId, alex.id);
    await crm.linkContact(other.id, sam.id);

    expect((await crm.getApplication(applicationId))!.contacts).toEqual([
      { id: alex.id, name: "Alex Chen", role: null, email: null, linkedin: null, company: null },
      {
        id: sam.id,
        name: "Sam Rivera",
        role: "Engineering Manager",
        email: "sam@figma.com",
        linkedin: "https://www.linkedin.com/in/samrivera",
        company: "Figma",
      },
    ]);

    await crm.unlinkContact(applicationId, sam.id);

    expect((await crm.getApplication(applicationId))!.contacts.map((c) => c.name)).toEqual(["Alex Chen"]);
    expect((await crm.getApplication(other.id))!.contacts.map((c) => c.name)).toEqual(["Sam Rivera"]);
    expect((await crm.listContacts()).map((c) => c.name)).toEqual(["Alex Chen", "Sam Rivera"]);
  });
});

describe("follow-ups", () => {
  it("are due on the board from the follow-up date onwards, by the Clock", async () => {
    const { crm, clock, jobId, applicationId } = await crmWithApplication();
    const tomorrow = await crm.saveJob(jobId("Software Engineer - Application Platform"));
    const none = await crm.saveJob(jobId("Security Engineer"));
    clock.set("2026-12-21T12:00:00Z");

    await crm.setFollowUp(applicationId, "2026-12-21");
    await crm.setFollowUp(tomorrow.id, "2026-12-22");

    const card = async (id: number) => (await crm.listBoard()).flatMap((c) => c.applications).find((a) => a.id === id)!;
    expect(await card(applicationId)).toMatchObject({ followUpOn: "2026-12-21", followUpDue: true });
    expect(await card(tomorrow.id)).toMatchObject({ followUpOn: "2026-12-22", followUpDue: false });
    expect(await card(none.id)).toMatchObject({ followUpOn: null, followUpDue: false });

    clock.set("2026-12-23T12:00:00Z");
    expect((await card(tomorrow.id)).followUpDue).toBe(true);
    expect((await crm.getApplication(tomorrow.id))!.followUpDue).toBe(true);

    await crm.setFollowUp(tomorrow.id, null);
    expect(await card(tomorrow.id)).toMatchObject({ followUpOn: null, followUpDue: false });
  });

  it("rejects a date that isn't YYYY-MM-DD", async () => {
    const { crm, applicationId } = await crmWithApplication();
    await expect(crm.setFollowUp(applicationId, "next week")).rejects.toThrow();
    expect((await crm.getApplication(applicationId))!.followUpOn).toBeNull();
  });
});
