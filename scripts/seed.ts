/**
 * Seeds Companies from the vendored open-jobs-data company list.
 * Source and license: data/seed/README.md.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SeedCompany } from "@/core/crm";
import { getCrm } from "@/server/crm";

const rows = JSON.parse(
  readFileSync(join(process.cwd(), "data", "seed", "open-jobs-data-companies.json"), "utf8"),
) as SeedCompany[];

const { inserted } = await getCrm().seedCompanies(rows);
console.log(`Seeded ${inserted} new companies (${rows.length} rows in dataset).`);
