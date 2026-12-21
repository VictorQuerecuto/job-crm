import { mkdir, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import type Database from "better-sqlite3";
import type { DatabaseSnapshot } from "@/core/ports";

/**
 * Snapshots with SQLite's online backup API, which is consistent even while the
 * app writes (WAL mode). Writes to a .partial file first so a failed snapshot
 * never leaves a truncated copy under the final name.
 */
export class SqliteSnapshot implements DatabaseSnapshot {
  constructor(private sqlite: Database.Database) {}

  async snapshot(to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true });
    const partial = `${to}.partial`;
    try {
      await this.sqlite.backup(partial);
      await rename(partial, to);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
  }
}
