/** Monthly Common Crawl scan for new Greenhouse, Lever and Ashby boards (run by launchd: npm run schedule:install). */
import { getCrm } from "@/server/crm";

const started = Date.now();
const report = await getCrm().discoverCompanies();
const seconds = ((Date.now() - started) / 1000).toFixed(1);

if (report.error) {
  console.error(`Discovery failed: ${report.error}`);
  process.exit(1);
}
if (report.upToDate) {
  console.log(`${report.index} was already processed; nothing to do.`);
} else {
  for (const c of report.inserted) console.log(`  + ${c.ats}/${c.slug}`);
  for (const url of report.failedRequests) console.warn(`  ✗ ${url}`);
  console.log(
    [
      `Index ${report.index}${report.complete ? "" : " (incomplete: will retry next run)"}`,
      `CDX requests: ${report.pagesFetched} ok, ${report.pagesFailed} failed`,
      `URLs seen: ${report.urlsSeen}; boards: ${report.candidates} (${report.known} known)`,
      `Checked ${report.candidates - report.known}: ${report.inserted.length} added, ${report.rejected} rejected`,
      `Took ${seconds}s`,
    ].join("\n"),
  );
}
if (!report.complete) process.exit(2);
