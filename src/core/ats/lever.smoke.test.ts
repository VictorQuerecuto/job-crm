import { describe, expect, it } from "vitest";
import { FetchHttpClient } from "@/adapters";
import { lever } from "./lever";

/** Opt-in: hits the real Lever API. Run with `npm run test:smoke`. */
describe.skipIf(!process.env.SMOKE)("Lever smoke", () => {
  it("fetches and normalizes a real public board", async () => {
    const result = await lever.fetchBoard(new FetchHttpClient(), "palantir");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.jobs.length).toBeGreaterThan(0);
    const [job] = result.jobs;
    expect(job.atsJobId).toMatch(/^[0-9a-f-]{36}$/);
    expect(job.url).toMatch(/^https:\/\/jobs\.lever\.co\//);
    expect(job.description).toContain("<");
    expect(job.postedAt).toBeInstanceOf(Date);
  });
});
