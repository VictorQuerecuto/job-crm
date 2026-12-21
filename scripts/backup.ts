/**
 * Nightly backup: copies the SQLite database into the crm-backups folder and keeps the 14 most recent copies.
 * Usage: tsx scripts/backup.ts [dir]   (default: $JOB_CRM_BACKUP_DIR or ~/Downloads/Documents/Job Search/crm-backups)
 */
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { NodeFileSystem, systemClock } from "@/adapters";
import { backupDatabase } from "@/core/backup";
import { databasePath } from "@/server/crm";

const backupDir =
  process.argv[2] ??
  process.env.JOB_CRM_BACKUP_DIR ??
  join(homedir(), "Downloads", "Documents", "Job Search", "crm-backups");

// The app may be writing (WAL mode), so take a consistent snapshot with SQLite's
// online backup API first, then hand that single file to the core to copy and prune.
const scratch = mkdtempSync(join(tmpdir(), "job-crm-backup-"));
try {
  const snapshot = join(scratch, "job-crm.db");
  const sqlite = new Database(databasePath(), { readonly: true, fileMustExist: true });
  try {
    await sqlite.backup(snapshot);
  } finally {
    sqlite.close();
  }
  const { created, removed } = await backupDatabase(
    { fs: new NodeFileSystem(), clock: systemClock },
    { databasePath: snapshot, backupDir },
  );
  console.log(`Backed up to ${created}${removed.length ? `; removed ${removed.length} old ${removed.length === 1 ? "copy" : "copies"}` : ""}.`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
