/**
 * Nightly backup: snapshots the SQLite database into the crm-backups folder and keeps the 14 most recent copies.
 * Usage: tsx scripts/backup.ts [dir]   (default: $JOB_CRM_BACKUP_DIR or ~/Downloads/Documents/Job Search/crm-backups)
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { getCrm } from "@/server/crm";

const backupDir =
  process.argv[2] ??
  process.env.JOB_CRM_BACKUP_DIR ??
  join(homedir(), "Downloads", "Documents", "Job Search", "crm-backups");

const { created, removed } = await getCrm().backup(backupDir);
console.log(`Backed up to ${created}${removed.length ? `; removed ${removed.length} old ${removed.length === 1 ? "copy" : "copies"}` : ""}.`);
