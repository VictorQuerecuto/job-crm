import type Database from "better-sqlite3";

/** One statement's result as read from SQLite: its column names and every row returned. */
export interface StatementRead {
  sql: string;
  columns: string[];
  rows: unknown[][];
}

/**
 * Records what the app reads from the database, at the driver boundary: every
 * row each statement returns, with its column names. Lets a test check what
 * was read (e.g. no descriptions for Jobs not shown), not how it was queried.
 */
export class DatabaseReads {
  private log: StatementRead[] | null = null;

  constructor(sqlite: Database.Database) {
    const prepare = sqlite.prepare.bind(sqlite);
    sqlite.prepare = ((source: string) => this.wrap(prepare(source), source)) as typeof sqlite.prepare;
  }

  /** Runs `fn` and returns what it read from the database. */
  async during<T>(fn: () => Promise<T>): Promise<{ result: T; reads: StatementRead[] }> {
    const reads: StatementRead[] = [];
    this.log = reads;
    try {
      return { result: await fn(), reads };
    } finally {
      this.log = null;
    }
  }

  private wrap(stmt: Database.Statement, sql: string): Database.Statement {
    const record = (rows: unknown[]) => {
      if (!this.log || !stmt.reader) return;
      const columns = stmt.columns().map((c) => c.name);
      this.log.push({ sql, columns, rows: rows.map((r) => (Array.isArray(r) ? r : Object.values(r as object))) });
    };
    const proxy: Database.Statement = new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop === "all") return (...args: unknown[]) => {
          const rows = value.apply(target, args) as unknown[];
          record(rows);
          return rows;
        };
        if (prop === "get") return (...args: unknown[]) => {
          const row = value.apply(target, args);
          record(row === undefined ? [] : [row]);
          return row;
        };
        if (prop === "iterate") return (...args: unknown[]) => {
          const rows = [...(value.apply(target, args) as Iterable<unknown>)];
          record(rows);
          return rows[Symbol.iterator]();
        };
        // Chainable modifiers (raw, pluck, bind, …) return the statement itself: keep returning the proxy.
        return (...args: unknown[]) => {
          const out = value.apply(target, args);
          return out === target ? proxy : out;
        };
      },
    });
    return proxy;
  }
}
