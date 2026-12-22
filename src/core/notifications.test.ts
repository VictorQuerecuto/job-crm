import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const ACME_BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";

const PROFILE = `# Master profile

## Skills claimed
- Languages: Java, SQL, Python
- Frameworks: Spring, Spring Boot
- Cloud/DevOps: AWS (Lambda, S3), Jenkins CI/CD, Git
`;

interface Posting {
  id: number;
  title: string;
  description: string;
}

const strong = (id: number, title = "Backend Engineer, Java"): Posting => ({
  id,
  title,
  description:
    "<p>You will build Java and Spring Boot services on AWS Lambda and S3, write SQL and Python, and ship through Jenkins CI/CD with Git.</p>",
});

const weak = (id: number, title = "iOS Engineer"): Posting => ({
  id,
  title,
  description: "<p>Build our consumer iPhone app in Swift and SwiftUI.</p>",
});

/** A Greenhouse board response in the recorded shape (see fixtures/greenhouse/figma.json). */
function greenhouseBoard(postings: Posting[]) {
  return JSON.stringify({
    jobs: postings.map((p) => ({
      id: p.id,
      title: p.title,
      absolute_url: `https://boards.greenhouse.io/acme/jobs/${p.id}`,
      location: { name: "Remote - US" },
      content: p.description.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
      first_published: "2026-12-01T09:00:00-05:00",
      updated_at: "2026-12-01T09:00:00-05:00",
    })),
    meta: { total: postings.length },
  });
}

async function harnessWithBoard(postings: Posting[]) {
  const harness = createTestCrm();
  await harness.fs.writeText("master-profile.md", PROFILE);
  await harness.crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
  harness.http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard(postings) });
  return harness;
}


describe("high-fit notification after a scheduled sync", () => {
  it("sends exactly one notification counting the new Jobs at or above the threshold", async () => {
    const { crm, notifier } = await harnessWithBoard([strong(1), strong(2, "Platform Engineer"), weak(3)]);
    await crm.updateNotificationSettings({ fitThreshold: 50 });

    await crm.sync({ notify: true });

    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].title).toBe("2 new matches");
  });

  it("sends nothing when no new Job clears the threshold", async () => {
    const { crm, notifier } = await harnessWithBoard([weak(1), weak(2, "Android Engineer")]);
    await crm.updateNotificationSettings({ fitThreshold: 50 });

    await crm.sync({ notify: true });

    expect(notifier.sent).toEqual([]);
  });

  it("doesn't count Jobs already seen by an earlier sync", async () => {
    const { crm, notifier, http, clock } = await harnessWithBoard([strong(1)]);
    await crm.updateNotificationSettings({ fitThreshold: 50 });
    clock.set("2026-12-21T07:00:00Z");
    await crm.sync({ notify: true });

    http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard([strong(1), strong(2, "Platform Engineer")]) });
    clock.set("2026-12-21T13:00:00Z");
    await crm.sync({ notify: true });

    expect(notifier.sent.map((n) => n.title)).toEqual(["1 new match", "1 new match"]);
  });

  it("links to the Feed filtered to exactly those Jobs", async () => {
    const { crm, notifier, http, clock } = await harnessWithBoard([strong(1, "Old Java Engineer")]);
    await crm.updateNotificationSettings({ fitThreshold: 50 });
    clock.set("2026-12-21T07:00:00Z");
    await crm.sync();

    http.respond(ACME_BOARD, {
      status: 200,
      body: greenhouseBoard([strong(1, "Old Java Engineer"), strong(2, "New Java Engineer"), weak(3)]),
    });
    clock.set("2026-12-21T13:00:00Z");
    await crm.sync({ notify: true });

    const url = notifier.sent[0].url!;
    const feed = await crm.openFeed(new URL(url, "http://localhost").searchParams);
    expect(feed.jobs.map((j) => j.title)).toEqual(["New Java Engineer"]);
  });

  it("never notifies for a manual (Refresh) sync", async () => {
    const { crm, notifier } = await harnessWithBoard([strong(1)]);
    await crm.updateNotificationSettings({ fitThreshold: 50 });

    await crm.sync();

    expect(notifier.sent).toEqual([]);
  });
});

describe("notification threshold setting", () => {
  it("defaults to 70 and is editable", async () => {
    const { crm } = createTestCrm();
    expect(await crm.getNotificationSettings()).toEqual({ fitThreshold: 70 });

    await crm.updateNotificationSettings({ fitThreshold: 55 });

    expect(await crm.getNotificationSettings()).toEqual({ fitThreshold: 55 });
  });
});

describe("new-matches count", () => {
  it("is how many Jobs the Feed shows at the link", async () => {
    const { crm, http, clock } = await harnessWithBoard([strong(1, "Old Java Engineer")]);
    await crm.updateNotificationSettings({ fitThreshold: 50 });
    clock.set("2026-12-21T07:00:00Z");
    await crm.sync();

    http.respond(ACME_BOARD, {
      status: 200,
      body: greenhouseBoard([strong(1, "Old Java Engineer"), strong(2), strong(3, "Platform Engineer, Java"), weak(4)]),
    });
    clock.set("2026-12-21T13:00:00Z");
    const { newMatches } = await crm.sync();

    const feed = await crm.openFeed(new URL(newMatches.href, "http://localhost").searchParams);
    expect(newMatches.count).toBe(2);
    expect(feed.jobs).toHaveLength(newMatches.count);
  });
});
