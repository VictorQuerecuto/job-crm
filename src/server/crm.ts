import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_RESUMES_DIR, realPorts, SqliteSnapshot } from "@/adapters";
import { createCrm, type Crm } from "@/core/crm";
import { openDatabase } from "./database";

/** Composition root shared by the Next.js app and the scripts. */
export function databasePath(): string {
  return process.env.JOB_CRM_DB ?? join(process.cwd(), "data", "job-crm.db");
}

const globalForCrm = globalThis as unknown as { __jobCrm?: Crm };

/** The tailor-resume skill's master profile: the source of truth for facts and fit-score keywords. */
export const DEFAULT_PROFILE_PATH = join(homedir(), ".claude", "skills", "tailor-resume", "references", "master-profile.md");

/** One CRM per process, wired to the real adapters and the local SQLite file. */
export function getCrm(): Crm {
  if (!globalForCrm.__jobCrm) {
    const { db, sqlite } = openDatabase(databasePath());
    globalForCrm.__jobCrm = createCrm({
      db,
      ports: realPorts({ database: new SqliteSnapshot(sqlite) }),
      profilePath: DEFAULT_PROFILE_PATH,
      resumesDir: DEFAULT_RESUMES_DIR,
    });
  }
  return globalForCrm.__jobCrm;
}
