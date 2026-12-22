import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type * as schema from "./schema";

/** The database connection the CRM core is given. Opened by src/server/database.ts. */
export type Db = BetterSQLite3Database<typeof schema>;
