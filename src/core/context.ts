import type { Db } from "./db/client";
import type { Ports } from "./ports";

/** What every CRM core module is built from: the database, the ports and the user it acts for. */
export interface CoreContext {
  db: Db;
  ports: Ports;
  userId: string;
}
