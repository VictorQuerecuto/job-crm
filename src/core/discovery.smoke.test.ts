import { describe, expect, it } from "vitest";
import { FetchHttpClient } from "@/adapters";
import { parseBoardUrl } from "./board-url";
import { COLLINFO_URL } from "./discovery";

/**
 * Opt-in: checks the real Common Crawl index server still answers in the shape
 * discovery relies on. A full scan is too slow for a test; use `npm run discover`.
 * The index server often returns 504s under load, so this retries.
 */
describe.skipIf(!process.env.SMOKE)("Common Crawl CDX smoke", () => {
  const http = new FetchHttpClient({ timeoutMs: 120_000, minIntervalMs: 2_000 });
  const getOk = async (url: string) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await http.get(url);
      if (res.status === 200) return res.body;
      await new Promise((r) => setTimeout(r, 5_000));
    }
    throw new Error(`no 200 from ${url}`);
  };

  it("lists indexes and pages Ashby board captures", { timeout: 600_000 }, async () => {
    const indexes = JSON.parse(await getOk(COLLINFO_URL)) as Array<{ id: string; "cdx-api": string }>;
    expect(indexes[0].id).toMatch(/^CC-MAIN-\d{4}-\d{2}$/);
    const api = indexes[0]["cdx-api"];

    const { pages } = JSON.parse(await getOk(`${api}?url=jobs.ashbyhq.com/*&output=json&showNumPages=true`)) as { pages: number };
    expect(pages).toBeGreaterThan(0);

    const lines = (await getOk(`${api}?url=jobs.ashbyhq.com/*&output=json&fl=url&page=0`)).trim().split("\n");
    const boards = lines.map((l) => parseBoardUrl((JSON.parse(l) as { url: string }).url)).filter(Boolean);
    expect(boards.length).toBeGreaterThan(0);
    expect(boards[0]).toMatchObject({ ats: "ashby" });
  });
});
