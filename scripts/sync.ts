/**
 * Fetches every active board and upserts Jobs that pass the loose filter.
 * `--notify` (the launchd schedule) sends one notification for new Jobs at or above the fit threshold.
 */
import { getCrm } from "@/server/crm";

const started = Date.now();
const notify = process.argv.includes("--notify");
const { boards, newMatches } = await getCrm().sync({ notify });
const failed = boards.filter((b) => !b.ok);
const stored = boards.reduce((n, b) => n + b.stored, 0);
for (const b of failed) console.warn(`  ✗ ${b.ats}/${b.slug}: ${b.error}${b.deactivated ? " (marked inactive)" : ""}`);
console.log(
  `Synced ${boards.length - failed.length}/${boards.length} boards, ${stored} jobs stored, in ${((Date.now() - started) / 1000).toFixed(1)}s.`,
);
console.log(`${newMatches.count} new ${newMatches.count === 1 ? "match" : "matches"} at or above the fit threshold.`);
