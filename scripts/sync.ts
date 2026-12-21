/** Fetches every active board and upserts Jobs that pass the loose filter. */
import { getCrm } from "@/server/crm";

const started = Date.now();
const { boards } = await getCrm().sync();
const failed = boards.filter((b) => !b.ok);
const stored = boards.reduce((n, b) => n + b.stored, 0);
for (const b of failed) console.warn(`  ✗ ${b.ats}/${b.slug}: ${b.error}${b.deactivated ? " (marked inactive)" : ""}`);
console.log(
  `Synced ${boards.length - failed.length}/${boards.length} boards, ${stored} jobs stored, in ${((Date.now() - started) / 1000).toFixed(1)}s.`,
);
