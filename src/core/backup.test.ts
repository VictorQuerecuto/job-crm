import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FixedClock, TempFileSystem } from "@/test/fakes";
import { backupDatabase } from "./backup";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "job-crm-backup-"));
  dirs.push(root);
  return { fs: new TempFileSystem(root), clock: new FixedClock(new Date("2026-12-21T03:00:00Z")) };
}

describe("nightly database backup", () => {
  it("copies the database into the backup folder under a timestamped name", async () => {
    const { fs, clock } = setup();
    await fs.writeText("data/job-crm.db", "SQLite format 3 contents");

    const result = await backupDatabase({ fs, clock }, { databasePath: "data/job-crm.db", backupDir: "crm-backups" });

    expect(result.created).toBe("crm-backups/job-crm-2026-12-21T03-00-00Z.db");
    expect(await fs.list("crm-backups")).toEqual(["job-crm-2026-12-21T03-00-00Z.db"]);
    expect(await fs.readText(result.created)).toBe("SQLite format 3 contents");
  });

  it("keeps only the 14 most recent copies, leaving other files alone", async () => {
    const { fs, clock } = setup();
    await fs.writeText("data/job-crm.db", "db");
    // Fourteen earlier nightly copies, Dec 7–20, plus an unrelated file.
    for (let day = 7; day <= 20; day++) {
      await fs.writeText(`crm-backups/job-crm-2026-12-${String(day).padStart(2, "0")}T03-00-00Z.db`, "old");
    }
    await fs.writeText("crm-backups/notes.txt", "keep me");

    const result = await backupDatabase({ fs, clock }, { databasePath: "data/job-crm.db", backupDir: "crm-backups" });

    expect(result.removed).toEqual(["crm-backups/job-crm-2026-12-07T03-00-00Z.db"]);
    const remaining = (await fs.list("crm-backups")).sort();
    expect(remaining).toHaveLength(15);
    expect(remaining[0]).toBe("job-crm-2026-12-08T03-00-00Z.db");
    expect(remaining).toContain("job-crm-2026-12-21T03-00-00Z.db");
    expect(remaining).toContain("notes.txt");
  });
});
