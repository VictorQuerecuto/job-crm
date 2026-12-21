import { join } from "node:path";
import { DEFAULT_RESUMES_DIR, realPorts } from "@/adapters";
import { createCrm, type Crm } from "@/core/crm";
import { openDatabase } from "@/core/db/client";

/** Composition root shared by the Next.js app and the scripts. */
export function databasePath(): string {
  return process.env.JOB_CRM_DB ?? join(process.cwd(), "data", "job-crm.db");
}

const globalForCrm = globalThis as unknown as { __jobCrm?: Crm };

/** One CRM per process, wired to the real adapters and the local SQLite file. */
export function getCrm(): Crm {
  if (!globalForCrm.__jobCrm) {
    const { db } = openDatabase(databasePath());
    globalForCrm.__jobCrm = createCrm({ db, ports: realPorts(), resumesDir: DEFAULT_RESUMES_DIR });
  }
  return globalForCrm.__jobCrm;
}
