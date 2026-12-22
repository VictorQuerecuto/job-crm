import { eq } from "drizzle-orm";
import type { CoreContext } from "./context";
import { companies, jobs, type Company } from "./db/schema";
import { addCompanyFromUrl, discoverCompanies, type DiscoveryOptions } from "./discovery";
import type { Fit } from "./fit";
import { importResumes, type ImportReport } from "./import-resumes";
import { manualCompanyId } from "./manual-company";

export { manualSlug } from "./manual-company";

export interface SeedCompany {
  name: string;
  /** ATS name as it appears in the seed dataset; non-supported platforms are skipped. */
  platform: string;
  slug: string;
}

export interface ManualJobInput {
  company: string;
  title: string;
  url: string;
  description: string;
  location?: string;
  remote?: boolean;
}

const SEEDABLE_ATS = ["greenhouse", "lever", "ashby"] as const;

/** Companies and the ways they arrive: seed data, discovery, pasted URLs, manual Jobs and resume imports. */
export function createCompanies(ctx: CoreContext, { fit }: { fit: Fit }) {
  const { db, ports, userId } = ctx;

  return {
    /** Monthly Common Crawl scan for new ATS boards; see discovery.ts. */
    discoverCompanies: (opts?: DiscoveryOptions) => discoverCompanies(ctx, opts),

    /** Adds the board behind a pasted careers, board or posting URL as a manual Company. */
    addCompanyFromUrl: (url: string) => addCompanyFromUrl(ctx, url),

    /** This user's Companies, by name. */
    async listCompanies(): Promise<Array<Pick<Company, "id" | "ats" | "slug" | "name" | "source" | "blocked" | "active">>> {
      return db
        .select({
          id: companies.id,
          ats: companies.ats,
          slug: companies.slug,
          name: companies.name,
          source: companies.source,
          blocked: companies.blocked,
          active: companies.active,
        })
        .from(companies)
        .where(eq(companies.userId, userId))
        .orderBy(companies.name)
        .all();
    },

    /** Inserts seed Companies; already-known (ats, slug) pairs are left untouched. */
    async seedCompanies(rows: SeedCompany[]): Promise<{ inserted: number }> {
      const values = rows
        .filter((r): r is SeedCompany & { platform: (typeof SEEDABLE_ATS)[number] } =>
          (SEEDABLE_ATS as readonly string[]).includes(r.platform),
        )
        .map((r) => ({ userId, ats: r.platform, slug: r.slug, name: r.name, source: "seed" as const }));
      if (values.length === 0) return { inserted: 0 };
      const inserted = db.insert(companies).values(values).onConflictDoNothing().returning({ id: companies.id }).all();
      return { inserted: inserted.length };
    },

    /**
     * "+ Add job": stores a posting from a system the feed doesn't cover (Workday,
     * iCIMS, company sites) under a manual Company. Manual Companies have no ATS
     * client, so sync never fetches them and never marks their Jobs closed.
     * Re-adding the same URL for the same Company updates the Job in place.
     */
    async addManualJob(input: ManualJobInput): Promise<{ id: number }> {
      const name = input.company.trim();
      const url = input.url.trim();
      const title = input.title.trim();
      if (!name || !url || !title || !input.description.trim()) {
        throw new Error("Company, title, URL and description are required");
      }
      const now = ports.clock.now();
      const added = db.transaction((tx) => {
        const companyId = manualCompanyId(tx, userId, name);
        const fields = {
          title,
          location: input.location?.trim() ?? "",
          remote: input.remote ?? false,
          url,
          description: input.description,
          lastSeenAt: now,
        };
        return tx
          .insert(jobs)
          .values({ ...fields, userId, companyId, atsJobId: url, firstSeenAt: now })
          .onConflictDoUpdate({ target: [jobs.companyId, jobs.atsJobId], set: fields })
          .returning({ id: jobs.id })
          .get();
      });
      await fit.rescoreAll();
      return added;
    },

    /**
     * One-time import of past tailored resume PDFs from `dir`. See import-resumes.ts.
     * Safe to re-run: files already imported are left alone.
     */
    async importResumes(dir: string): Promise<ImportReport> {
      return importResumes(ctx, dir);
    },
  };
}
