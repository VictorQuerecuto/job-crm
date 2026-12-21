import { and, eq } from "drizzle-orm";
import { manualSlug } from "./crm";
import type { Db } from "./db/client";
import { applications, companies, jobs, statusChanges } from "./db/schema";
import type { Ports } from "./ports";

export interface ImportedResume {
  file: string;
  applicationId: number;
  company: string;
  role: string;
  appliedAt: Date;
}

export interface ImportReport {
  imported: ImportedResume[];
  /** Matching files skipped because an earlier run already imported them. */
  alreadyImported: number;
  /** Files that don't match the naming pattern (hidden files such as .DS_Store aren't listed). */
  skipped: string[];
}

/**
 * One-time import of past tailored resumes named `<Prefix>_Resume_<Company>_<Role>.pdf`.
 * Each becomes a manual Company and Job plus an Application in Applied, dated from
 * the file's modification time, with the PDF linked.
 */
export async function importResumes(
  { db, ports, userId }: { db: Db; ports: Ports; userId: string },
  dir: string,
): Promise<ImportReport> {
  const report: ImportReport = { imported: [], alreadyImported: 0, skipped: [] };
  for (const file of (await ports.fs.list(dir)).sort()) {
    if (file.startsWith(".")) continue;
    const parsed = parseResumeFileName(file);
    if (!parsed) {
      report.skipped.push(file);
      continue;
    }
    const atsJobId = `resume-import:${file}`;
    const existing = db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.userId, userId), eq(jobs.atsJobId, atsJobId)))
      .get();
    if (existing) {
      report.alreadyImported++;
      continue;
    }
    const path = `${dir.replace(/\/+$/, "")}/${file}`;
    const appliedAt = await ports.fs.modifiedAt(path);
    const applicationId = db.transaction((tx) => {
      const slug = manualSlug(parsed.company);
      const company =
        tx
          .insert(companies)
          .values({ userId, ats: "manual", slug, name: parsed.company, source: "manual" })
          .onConflictDoNothing()
          .returning({ id: companies.id })
          .get() ??
        tx
          .select({ id: companies.id })
          .from(companies)
          .where(and(eq(companies.userId, userId), eq(companies.ats, "manual"), eq(companies.slug, slug)))
          .get()!;
      const job = tx
        .insert(jobs)
        .values({
          userId,
          companyId: company.id,
          atsJobId,
          title: parsed.role,
          location: "",
          url: "",
          description: `Imported from ${file}.`,
          firstSeenAt: appliedAt,
          lastSeenAt: appliedAt,
          triage: "saved",
        })
        .returning({ id: jobs.id })
        .get();
      const application = tx
        .insert(applications)
        .values({
          userId,
          jobId: job.id,
          status: "Applied",
          resumePdfPath: path,
          appliedAt,
          createdAt: appliedAt,
          updatedAt: appliedAt,
        })
        .returning({ id: applications.id })
        .get();
      tx.insert(statusChanges)
        .values({ userId, applicationId: application.id, from: null, to: "Applied", at: appliedAt })
        .run();
      return application.id;
    });
    report.imported.push({ file, applicationId, company: parsed.company, role: parsed.role, appliedAt });
  }
  return report;
}

const RESUME_FILE = /^.+?_Resume_([^_]+)_(.+)\.pdf$/i;

/** `Victor_Querecuto_Resume_Stripe_Senior_Software_Engineer.pdf` → Stripe / "Senior Software Engineer". */
function parseResumeFileName(file: string): { company: string; role: string } | null {
  const match = RESUME_FILE.exec(file);
  if (!match) return null;
  const company = match[1].trim();
  const role = match[2].replace(/_+/g, " ").trim();
  if (!company || !role) return null;
  return { company, role };
}
