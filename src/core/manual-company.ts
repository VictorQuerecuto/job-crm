import { and, eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { companies } from "./db/schema";

/** Manual Companies are keyed by a normalised name so "Bigcorp" and "bigcorp " share one. */
export function manualSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || name.toLowerCase();
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The id of the user's manual Company with this name, creating it if needed. Call inside a transaction. */
export function manualCompanyId(tx: Tx, userId: string, name: string): number {
  const slug = manualSlug(name);
  const created = tx
    .insert(companies)
    .values({ userId, ats: "manual", slug, name, source: "manual" })
    .onConflictDoNothing()
    .returning({ id: companies.id })
    .get();
  if (created) return created.id;
  return tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.userId, userId), eq(companies.ats, "manual"), eq(companies.slug, slug)))
    .get()!.id;
}
