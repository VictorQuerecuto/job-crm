/**
 * One-time import of past tailored resume PDFs as Applied Applications.
 * Usage: npm run import-resumes -- [dir]   (default: $JOB_CRM_RESUMES_DIR or ~/Downloads/Documents/Job Search/Resumes)
 * Safe to re-run: already-imported files are left alone.
 */
import { DEFAULT_RESUMES_DIR } from "@/adapters";
import { getCrm } from "@/server/crm";

const dir = process.argv[2] ?? DEFAULT_RESUMES_DIR;

const report = await getCrm().importResumes(dir);
for (const r of report.imported) {
  console.log(`Imported ${r.company} — ${r.role} (applied ${r.appliedAt.toISOString().slice(0, 10)})`);
}
for (const file of report.skipped) console.log(`Skipped (name doesn't match <Prefix>_Resume_<Company>_<Role>.pdf): ${file}`);
console.log(`${report.imported.length} imported, ${report.alreadyImported} already imported, ${report.skipped.length} skipped.`);
