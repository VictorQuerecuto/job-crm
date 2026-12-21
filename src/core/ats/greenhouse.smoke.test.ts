import { describe, expect, it } from "vitest";
import { FetchHttpClient } from "@/adapters";
import { greenhouse } from "./greenhouse";

/** Opt-in: hits the real Greenhouse API. Run with `npm run test:smoke`. */
describe.skipIf(!process.env.SMOKE)("Greenhouse smoke", () => {
  it("fetches and normalizes a real public board", async () => {
    const result = await greenhouse.fetchBoard(new FetchHttpClient(), "figma");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.jobs.length).toBeGreaterThan(0);
    const [job] = result.jobs;
    expect(job.atsJobId).toMatch(/^\d+$/);
    expect(job.url).toMatch(/^https:\/\//);
    expect(job.description).toContain("<");
  });
});
