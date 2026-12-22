import type { CoreContext } from "./context";

export const BACKUPS_TO_KEEP = 14;

export interface BackupResult {
  /** Path of the new copy. */
  created: string;
  /** Older copies deleted to stay within the limit. */
  removed: string[];
}

/** Backup file names: `job-crm-<UTC timestamp>.db`, which sort oldest first. */
const BACKUP_FILE = /^job-crm-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.db$/;

/**
 * Snapshots the database into `backupDir` under a UTC-timestamped name, then
 * deletes all but the `keep` most recent copies. Other files in the folder are left alone.
 */
export async function backupDatabase(
  { ports }: CoreContext,
  backupDir: string,
  keep = BACKUPS_TO_KEEP,
): Promise<BackupResult> {
  const dir = backupDir.replace(/\/+$/, "");
  const stamp = ports.clock.now().toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
  const created = `${dir}/job-crm-${stamp}.db`;
  await ports.database.snapshot(created);

  const copies = (await ports.fs.list(dir)).filter((f) => BACKUP_FILE.test(f)).sort();
  const removed = copies.slice(0, Math.max(0, copies.length - keep)).map((f) => `${dir}/${f}`);
  for (const path of removed) await ports.fs.remove(path);
  return { created, removed };
}
