import { describe, expect, it } from "vitest";
import { createTestCrm } from "@/test/harness";

describe("nightly database backup", () => {
  it("snapshots the database into the backup folder under a UTC-timestamped name", async () => {
    const { crm, fs, clock } = createTestCrm();
    clock.set("2026-12-21T03:00:00Z");

    const result = await crm.backup("crm-backups/");

    expect(result).toEqual({ created: "crm-backups/job-crm-2026-12-21T03-00-00Z.db", removed: [] });
    expect(await fs.list("crm-backups")).toEqual(["job-crm-2026-12-21T03-00-00Z.db"]);
    expect(await fs.readText(result.created)).toMatch(/^SQLite format 3/);
  });

  it("keeps only the 14 most recent copies, leaving other files alone", async () => {
    const { crm, fs, clock } = createTestCrm();
    clock.set("2026-12-21T03:00:00Z");
    // Fourteen earlier nightly copies, Dec 7–20, plus an unrelated file.
    for (let day = 7; day <= 20; day++) {
      await fs.writeText(`crm-backups/job-crm-2026-12-${String(day).padStart(2, "0")}T03-00-00Z.db`, "old");
    }
    await fs.writeText("crm-backups/notes.txt", "keep me");

    const result = await crm.backup("crm-backups");

    expect(result.removed).toEqual(["crm-backups/job-crm-2026-12-07T03-00-00Z.db"]);
    const remaining = (await fs.list("crm-backups")).sort();
    expect(remaining).toHaveLength(15);
    expect(remaining[0]).toBe("job-crm-2026-12-08T03-00-00Z.db");
    expect(remaining).toContain("job-crm-2026-12-21T03-00-00Z.db");
    expect(remaining).toContain("notes.txt");
  });
});
