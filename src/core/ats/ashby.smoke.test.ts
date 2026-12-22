import { describe, expect, it } from "vitest";
import { FetchHttpClient } from "@/adapters";
import { ashby } from "./ashby";

/** Opt-in: hits the real Ashby API. Run with `npm run test:smoke`. */
describe.skipIf(!process.env.SMOKE)("Ashby smoke", () => {
  it("fetches and normalizes a real public board", async () => {
    const result = await ashby.fetchBoard(new FetchHttpClient(), "ramp");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.jobs.length).toBeGreaterThan(0);
    const [job] = result.jobs;
    expect(job.atsJobId).toMatch(/^[0-9a-f-]{36}$/);
    expect(job.url).toMatch(/^https:\/\/jobs\.ashbyhq\.com\//);
    expect(job.description).toContain("<");
    expect(job.postedAt).toBeInstanceOf(Date);
  });
});
