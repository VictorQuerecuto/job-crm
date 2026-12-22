import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { createCrm, type CrmDeps } from "@/core/crm";
import { SqliteSnapshot } from "@/adapters/sqlite-snapshot";
import { openDatabase } from "@/server/database";
import { DatabaseReads } from "./db-reads";
import {
  FakeTailoringProvider,
  FixedClock,
  TempDatabaseSnapshot,
  RecordingNotifier,
  ReplayHttpClient,
  TempFileSystem,
} from "./fakes";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

/**
 * A CRM core wired to a real, freshly migrated SQLite file in a temp dir,
 * with a fake for every port. Cleaned up automatically after each test.
 */
export function createTestCrm(options: Pick<CrmDeps, "inactiveAfterFailures"> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "job-crm-test-"));
  const database = openDatabase(join(dir, "test.db"));
  // Wraps the connection's prepare() for its lifetime; it records only inside dbReads.during().
  const dbReads = new DatabaseReads(database.sqlite);
  const ports = {
    http: new ReplayHttpClient(),
    clock: new FixedClock(),
    notifier: new RecordingNotifier(),
    tailoring: new FakeTailoringProvider(),
    fs: new TempFileSystem(dir),
    database: new TempDatabaseSnapshot(new SqliteSnapshot(database.sqlite), dir),
  };
  const crm = createCrm({ db: database.db, ports, resumesDir: "Resumes", profilePath: "master-profile.md", ...options });
  cleanups.push(() => {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { crm, dbReads, ...ports };
}
