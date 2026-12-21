import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

const ACME_BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true";

/** A trimmed master profile in the shape of the tailor-resume skill's master-profile.md. */
const PROFILE = `# Master profile

## Acme Corp — Orlando, FL · 2022 – 2026
Title: **Full Stack Developer**
- Built Java microservices with Spring Boot and REST APIs.
- Managed Jenkins CI/CD pipelines; root cause with Splunk.

## Skills claimed
- Languages: Java, SQL, Python
- Frameworks: Spring, Spring Boot, Node.js
- Cloud/DevOps: AWS (Lambda, S3), Jenkins CI/CD, Git
- Databases: Oracle, MySQL; query design and tuning

## Not claimed — never add unless confirmed
Kafka, Kubernetes, React, Golang
`;

interface Posting {
  title: string;
  description: string;
}

/** A Greenhouse board response in the recorded shape (see fixtures/greenhouse/figma.json). */
function greenhouseBoard(postings: Posting[]) {
  return JSON.stringify({
    jobs: postings.map((p, i) => ({
      id: 2000 + i,
      title: p.title,
      absolute_url: `https://boards.greenhouse.io/acme/jobs/${2000 + i}`,
      location: { name: "Remote - US" },
      content: p.description.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
      first_published: `2026-12-0${i + 1}T09:00:00-05:00`,
      updated_at: "2026-12-01T09:00:00-05:00",
    })),
    meta: { total: postings.length },
  });
}

const MATCHING: Posting = {
  title: "Backend Engineer, Java",
  description:
    "<p>You will build Java and Spring Boot microservices on AWS Lambda and S3, write SQL, and ship through Jenkins CI/CD with Git.</p>",
};

const UNRELATED: Posting = {
  title: "iOS Engineer",
  description: "<p>Build our consumer iPhone app in Swift and SwiftUI. Experience with Kafka, Kubernetes and React a plus.</p>",
};

async function syncedCrm(postings: Posting[], profile = PROFILE) {
  const harness = createTestCrm();
  await harness.fs.writeText("master-profile.md", profile);
  await harness.crm.seedCompanies([{ name: "Acme", platform: "greenhouse", slug: "acme" }]);
  harness.http.respond(ACME_BOARD, { status: 200, body: greenhouseBoard(postings) });
  await harness.crm.sync();
  return harness;
}

function scoresByTitle(feed: Array<{ title: string; fitScore: number | null }>) {
  return Object.fromEntries(feed.map((j) => [j.title, j.fitScore]));
}

describe("fit score", () => {
  it("scores a posting rich in profile keywords above an unrelated one, within 0–100", async () => {
    const { crm } = await syncedCrm([MATCHING, UNRELATED]);

    const scores = scoresByTitle(await crm.listFeed());

    const matching = scores[MATCHING.title]!;
    const unrelated = scores[UNRELATED.title]!;
    expect(matching).toBeGreaterThan(unrelated);
    for (const s of [matching, unrelated]) {
      expect(Number.isInteger(s)).toBe(true);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(100);
    }
  });

  it("sorts the Feed by fit score, best first, by default", async () => {
    // UNRELATED is posted last, so newest-first ordering would put it on top.
    const { crm } = await syncedCrm([MATCHING, UNRELATED]);

    const feed = await crm.listFeed();

    expect(feed.map((j) => j.title)).toEqual([MATCHING.title, UNRELATED.title]);
  });

  it("recomputes scores when the keyword list in Settings is edited", async () => {
    const { crm } = await syncedCrm([MATCHING, UNRELATED]);
    const before = scoresByTitle(await crm.listFeed());

    await crm.updateFitSettings({ keywords: ["Swift", "SwiftUI", "iOS", "iPhone"] });

    expect((await crm.getFitSettings()).keywords).toEqual(["Swift", "SwiftUI", "iOS", "iPhone"]);
    const after = scoresByTitle(await crm.listFeed());
    expect(after[UNRELATED.title]!).toBeGreaterThan(before[UNRELATED.title]!);
  });

  it("recomputes scores when the profile file changes", async () => {
    const { crm, fs } = await syncedCrm([MATCHING, UNRELATED]);
    const before = scoresByTitle(await crm.listFeed());

    await fs.writeText("master-profile.md", "# Profile\n\n## Skills\n- Mobile: Swift, SwiftUI, iOS\n");
    await crm.refreshFitScores();

    const after = scoresByTitle(await crm.listFeed());
    expect(after[UNRELATED.title]!).toBeGreaterThan(before[UNRELATED.title]!);
    expect(after[MATCHING.title]!).toBeLessThan(before[MATCHING.title]!);
  });

  it("reads the profile from the path set in Settings", async () => {
    const { crm, fs } = await syncedCrm([MATCHING, UNRELATED]);
    await fs.writeText("other/profile.md", "# Profile\n\n## Skills\n- Mobile: Swift, SwiftUI, iOS\n");

    await crm.updateFitSettings({ profilePath: "other/profile.md" });

    const feed = await crm.listFeed();
    expect(feed[0]!.title).toBe(UNRELATED.title);
  });
});

describe("Profile", () => {
  it("returns the master profile text and the keywords taken from it, never those marked not claimed", async () => {
    const { crm, fs } = createTestCrm();
    await fs.writeText("master-profile.md", PROFILE);

    const profile = await crm.getProfile();

    expect(profile).toMatchObject({ ok: true, path: "master-profile.md", markdown: PROFILE });
    const terms = profile.ok ? profile.keywords.map((k) => k.term) : [];
    expect(terms).toEqual(
      expect.arrayContaining(["Java", "SQL", "Python", "Spring Boot", "Node.js", "AWS", "Lambda", "S3", "Jenkins CI/CD", "MySQL", "query design and tuning"]),
    );
    expect(terms).not.toContain("Kafka");
    expect(terms).not.toContain("React");
  });

  it("reports a missing profile file instead of failing", async () => {
    const { crm } = createTestCrm();

    expect(await crm.getProfile()).toMatchObject({ ok: false, path: "master-profile.md" });
  });
});
