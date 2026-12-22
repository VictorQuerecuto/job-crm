import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

/** Stores a Job with this (third-party) description and returns what getJob shows for it. */
async function shownDescription(description: string) {
  const { crm } = createTestCrm();
  const { id } = await crm.addManualJob({ company: "Acme", title: "Engineer", url: "https://acme.example/1", description });
  return (await crm.getJob(id))!.description;
}

describe("a Job's description, as getJob returns it", () => {
  it("keeps formatting tags and safe links, dropping attributes", async () => {
    expect(
      await shownDescription(
        '<div class="content-intro"><h2 style="x">About</h2><p>We <strong>build</strong> <a href="https://acme.com/jobs" onclick="evil()">tools</a>.</p><ul><li>One</li></ul><br/></div>',
      ),
    ).toBe(
      '<div><h2>About</h2><p>We <strong>build</strong> <a href="https://acme.com/jobs" target="_blank" rel="noreferrer">tools</a>.</p><ul><li>One</li></ul><br></div>',
    );
  });

  it("removes scripts, styles, frames and their contents", async () => {
    expect(
      await shownDescription('<p>Hi</p><script>alert(1)</script><style>p{}</style><iframe src="x"></iframe><!-- note -->'),
    ).toBe("<p>Hi</p>");
  });

  it("drops disallowed tags but keeps their text, and drops unsafe links", async () => {
    expect(await shownDescription('<img src=x onerror="alert(1)"><form>Text</form><a href="javascript:alert(1)">x</a>')).toBe(
      "Text<a>x</a>",
    );
  });

  it("is not fooled by > inside quoted attributes", async () => {
    expect(await shownDescription('<p title="a>b" onmouseover="alert(1)">ok</p>')).toBe("<p>ok</p>");
  });
});

describe("a Job's Application, as getJob returns it", () => {
  async function manualJob() {
    const { crm } = createTestCrm();
    const { id } = await crm.addManualJob({ company: "Acme", title: "Engineer", url: "https://acme.example/1", description: "<p>Hi</p>" });
    return { crm, id };
  }

  it("is null until the Job is saved", async () => {
    const { crm, id } = await manualJob();
    expect((await crm.getJob(id))!.application).toBeNull();
  });

  it("is the saved Application's id and current status", async () => {
    const { crm, id } = await manualJob();
    const saved = await crm.saveJob(id);
    expect((await crm.getJob(id))!.application).toEqual({ id: saved.id, status: "Saved" });

    await crm.changeStatus(saved.id, "Applied");
    expect((await crm.getJob(id))!.application).toEqual({ id: saved.id, status: "Applied" });
  });

  it("exists for a dismissed Job saved from its page", async () => {
    const { crm, id } = await manualJob();
    await crm.dismissJob(id);
    const saved = await crm.saveJob(id);
    expect((await crm.getJob(id))!.application).toEqual({ id: saved.id, status: "Saved" });
  });
});
