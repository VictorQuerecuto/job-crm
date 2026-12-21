# Company discovery

Two ways new Companies arrive (besides the one-off seed):

- **Monthly Common Crawl scan** (`npm run discover`, scheduled by `npm run schedule:install` for 09:00 on the 2nd of each month). It reads the newest index listed at `index.commoncrawl.org/collinfo.json` and queries its CDX API for `boards.greenhouse.io/*`, `job-boards.greenhouse.io/*`, `jobs.lever.co/*` and `jobs.ashbyhq.com/*`. It extracts and normalises slugs, skips boards already known (matching is case-insensitive), checks each new board against its ATS API and inserts the live ones with source `commoncrawl`.
- **Add company** (`/companies/new`): paste a Greenhouse, Lever or Ashby board, posting, embed or API URL, or a company careers page that links to or embeds one. The board is checked before it's added with source `manual`.

## Pagination and the index cursor

For each pattern the scan asks for `showNumPages=true`, then fetches `page=0..N-1` with `fl=url`. A 404 means "no captures". Requests that get 429/5xx or no response are retried after 5s, 15s and 30s. Each run writes a `discovery_runs` row. The newest row with `complete = true` is the index last processed, and a later run on that same index does nothing. If any CDX request still fails after its retries, the run keeps the boards it found but is recorded as incomplete, so the next run scans that index again. Boards inserted the first time are already known by then, so they aren't checked twice.

The real HTTP client allows the index server 180s per request and spaces requests at least 1s apart.

## Observed volume and runtime (December 2026, index CC-MAIN-2026-51)

Both runs started from a fresh database seeded with 345 companies.

| | Run 1 | Run 2 |
|---|---|---|
| CDX requests ok / failed after retries | 4 / 3 | 29 / 6 (4 page counts + 31 pages) |
| Captured URLs read | 4,474 | 57,166 |
| Distinct boards (already known) | 1,088 (44) | 4,475 (236) |
| ATS checks: added / rejected | 1,001 / 43 | 3,651 / 588 (2,651 Greenhouse, 1,000 Ashby) |
| Wall time | 10.5 min | 47 min |

Findings:

- **The index server is overloaded.** It often answers 504 Gateway Time-out, including for the small `showNumPages` requests. In run 1 the Greenhouse and Lever page counts failed every retry. In run 2 six Greenhouse pages did. A complete pass will probably take several monthly (or manual) runs. Each retry costs only the CDX requests, because known boards are skipped.
- **Lever returns nothing.** `jobs.lever.co` disallows crawling, so Common Crawl holds only `robots.txt` captures for it. Lever boards come from the seed list and manual add.
- **ATS checks dominate the runtime.** Run 2 made about 4,200 board fetches, rate-limited per host. Greenhouse checks download the full board with content. If this becomes a problem, a lighter check endpoint would help.
- Ashby slugs vary in case (`Abridge` and `abridge`) and can contain spaces (`Anthos%20Capital`). Lever and Ashby slugs keep their case; Greenhouse slugs are lower-cased.
