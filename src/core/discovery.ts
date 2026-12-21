import { and, desc, eq } from "drizzle-orm";
import { atsClients } from "./ats";
import { boardKey, findBoardInHtml, nameFromSlug, parseBoardUrl, type BoardRef } from "./board-url";
import { mapWithConcurrency } from "./concurrency";
import type { Db } from "./db/client";
import { companies, discoveryRuns, type Company } from "./db/schema";
import type { HttpResponse, Ports } from "./ports";

export const COLLINFO_URL = "https://index.commoncrawl.org/collinfo.json";

/** URL patterns queried in each Common Crawl index. */
export const CDX_PATTERNS = [
  "boards.greenhouse.io/*",
  "job-boards.greenhouse.io/*",
  "jobs.lever.co/*",
  "jobs.ashbyhq.com/*",
] as const;

export interface DiscoveryOptions {
  /** Waits between attempts at one CDX request; one retry per entry. The index server often answers 503/504. */
  retryDelaysMs?: number[];
  /** Max ATS checks in flight at once. */
  concurrency?: number;
}

export interface DiscoveryReport {
  /** The Common Crawl index processed (or found already processed); null if the index list couldn't be read. */
  index: string | null;
  /** True when `index` had already been fully processed, so nothing was fetched. */
  upToDate: boolean;
  /** True when every CDX page was read; only then is the index recorded as processed. */
  complete: boolean;
  error?: string;
  /** CDX requests that succeeded / gave up after retries (page-count requests included). */
  pagesFetched: number;
  pagesFailed: number;
  /** CDX URLs that still failed after retries. */
  failedRequests: string[];
  urlsSeen: number;
  /** Distinct boards found in the captured URLs. */
  candidates: number;
  /** Candidates already known as Companies, so not checked. */
  known: number;
  inserted: BoardRef[];
  /** New candidates whose ATS check failed. */
  rejected: number;
}

export type AddCompanyResult =
  | { ok: true; created: boolean; company: Pick<Company, "id" | "ats" | "slug" | "name"> }
  | { ok: false; error: string };

interface Context {
  db: Db;
  ports: Ports;
  userId: string;
}

const DEFAULT_RETRY_DELAYS_MS = [5_000, 15_000, 30_000];
const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

/**
 * Monthly scan: reads the newest Common Crawl index for ATS board URLs, checks
 * boards not yet known against their ATS API and inserts the live ones as
 * commoncrawl Companies. An index is recorded as processed only once every
 * CDX page was read, so a partial run is picked up again next time.
 */
export async function discoverCompanies(ctx: Context, opts: DiscoveryOptions = {}): Promise<DiscoveryReport> {
  const { db, ports, userId } = ctx;
  const startedAt = ports.clock.now();
  const report: DiscoveryReport = {
    index: null,
    upToDate: false,
    complete: false,
    pagesFetched: 0,
    pagesFailed: 0,
    failedRequests: [],
    urlsSeen: 0,
    candidates: 0,
    known: 0,
    inserted: [],
    rejected: 0,
  };
  const get = async (url: string): Promise<HttpResponse | null> => {
    const res = await getWithRetry(ports, url, opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS);
    if (res && (res.status === 200 || res.status === 404)) {
      report.pagesFetched++;
      return res;
    }
    report.pagesFailed++;
    report.failedRequests.push(url);
    return null;
  };

  const newest = await newestIndex(ports, opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS);
  if (!newest.ok) return { ...report, error: newest.error };
  report.index = newest.id;
  if (lastProcessedIndex(ctx) === newest.id) return { ...report, upToDate: true, complete: true };

  const found = new Map<string, BoardRef>();
  for (const pattern of CDX_PATTERNS) {
    const base = `${newest.cdxApi}?url=${pattern}&output=json`;
    const count = await get(`${base}&showNumPages=true`);
    if (!count) continue;
    const pages = count.status === 404 ? 0 : pageCount(count.body);
    if (pages === null) {
      report.pagesFailed++;
      report.failedRequests.push(`${base}&showNumPages=true`);
      continue;
    }
    for (let page = 0; page < pages; page++) {
      const res = await get(`${base}&fl=url&page=${page}`);
      if (!res || res.status === 404) continue;
      for (const url of capturedUrls(res.body)) {
        report.urlsSeen++;
        const ref = parseBoardUrl(url);
        if (ref && !found.has(boardKey(ref))) found.set(boardKey(ref), ref);
      }
    }
  }
  report.candidates = found.size;

  const knownKeys = new Set(
    db
      .select({ ats: companies.ats, slug: companies.slug })
      .from(companies)
      .where(eq(companies.userId, userId))
      .all()
      .map((c) => `${c.ats}/${c.slug.toLowerCase()}`),
  );
  const fresh = [...found.values()].filter((ref) => !knownKeys.has(boardKey(ref)));
  report.known = found.size - fresh.length;

  const checks = await mapWithConcurrency(fresh, opts.concurrency ?? 4, async (ref) => ({
    ref,
    live: (await atsClients[ref.ats]!.fetchBoard(ports.http, ref.slug)).ok,
  }));
  for (const { ref, live } of checks) {
    if (!live) {
      report.rejected++;
      continue;
    }
    const row = db
      .insert(companies)
      .values({ userId, ats: ref.ats, slug: ref.slug, name: nameFromSlug(ref.slug), source: "commoncrawl" })
      .onConflictDoNothing()
      .returning({ id: companies.id })
      .get();
    if (row) report.inserted.push(ref);
  }

  report.complete = report.pagesFailed === 0;
  db.insert(discoveryRuns)
    .values({
      userId,
      crawlId: newest.id,
      startedAt,
      finishedAt: ports.clock.now(),
      complete: report.complete,
      pagesFetched: report.pagesFetched,
      pagesFailed: report.pagesFailed,
      candidates: report.candidates,
      inserted: report.inserted.length,
    })
    .run();
  return report;
}

/**
 * Manual add: works out the ATS and slug from a pasted URL (a board, posting
 * or API URL, or a company careers page that links or embeds a board), checks
 * the board is live and adds it as a manual Company.
 */
export async function addCompanyFromUrl(ctx: Context, url: string): Promise<AddCompanyResult> {
  const { db, ports, userId } = ctx;
  let ref = parseBoardUrl(url);
  if (!ref) {
    const page = await careersPage(ports, url);
    if (!page.ok) return page;
    ref = findBoardInHtml(page.html);
    if (!ref) return { ok: false, error: "No Greenhouse, Lever or Ashby job board found at that URL." };
  }
  const columns = { id: companies.id, ats: companies.ats, slug: companies.slug, name: companies.name };
  const existing = db
    .select(columns)
    .from(companies)
    .where(and(eq(companies.userId, userId), eq(companies.ats, ref.ats)))
    .all()
    .find((c) => c.slug.toLowerCase() === ref.slug.toLowerCase());
  if (existing) return { ok: true, created: false, company: existing };

  const check = await atsClients[ref.ats]!.fetchBoard(ports.http, ref.slug);
  if (!check.ok) return { ok: false, error: `No live ${ref.ats} board "${ref.slug}" (${check.error}).` };
  const company = db
    .insert(companies)
    .values({ userId, ats: ref.ats, slug: ref.slug, name: nameFromSlug(ref.slug), source: "manual" })
    .returning(columns)
    .get();
  return { ok: true, created: true, company };
}

function lastProcessedIndex({ db, userId }: Context): string | null {
  return (
    db
      .select({ crawlId: discoveryRuns.crawlId })
      .from(discoveryRuns)
      .where(and(eq(discoveryRuns.userId, userId), eq(discoveryRuns.complete, true)))
      .orderBy(desc(discoveryRuns.id))
      .get()?.crawlId ?? null
  );
}

async function newestIndex(
  ports: Ports,
  retryDelaysMs: number[],
): Promise<{ ok: true; id: string; cdxApi: string } | { ok: false; error: string }> {
  const res = await getWithRetry(ports, COLLINFO_URL, retryDelaysMs);
  if (res?.status !== 200) return { ok: false, error: `Common Crawl index list unavailable (${res ? `HTTP ${res.status}` : "network error"})` };
  try {
    const list = JSON.parse(res.body) as Array<{ id: string; "cdx-api": string }>;
    const newest = [...list].sort((a, b) => b.id.localeCompare(a.id))[0];
    if (!newest?.id || !newest["cdx-api"]) throw new Error("empty index list");
    return { ok: true, id: newest.id, cdxApi: newest["cdx-api"] };
  } catch (err) {
    return { ok: false, error: `Unreadable Common Crawl index list: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** GET with retries on 429, 5xx and network errors. Returns null only if the request never got a response. */
async function getWithRetry(ports: Ports, url: string, delaysMs: number[]): Promise<HttpResponse | null> {
  let last: HttpResponse | null = null;
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    if (attempt > 0) await sleep(delaysMs[attempt - 1]);
    try {
      last = await ports.http.get(url);
      if (last.status !== 429 && last.status < 500) return last;
    } catch {
      last = null;
    }
  }
  return last;
}

function pageCount(body: string): number | null {
  try {
    const pages = (JSON.parse(body) as { pages?: unknown }).pages;
    return typeof pages === "number" && pages >= 0 ? pages : null;
  } catch {
    return null;
  }
}

/** CDX `output=json` is one JSON object per line. */
function* capturedUrls(body: string): Generator<string> {
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    try {
      const url = (JSON.parse(line) as { url?: unknown }).url;
      if (typeof url === "string") yield url;
    } catch {
      // skip malformed lines
    }
  }
}

async function careersPage(ports: Ports, url: string): Promise<{ ok: true; html: string } | { ok: false; error: string }> {
  let target: string;
  try {
    target = new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`).toString();
  } catch {
    return { ok: false, error: "That doesn't look like a URL." };
  }
  try {
    const res = await ports.http.get(target);
    if (res.status !== 200) return { ok: false, error: `Couldn't load that page (HTTP ${res.status}).` };
    return { ok: true, html: res.body };
  } catch (err) {
    return { ok: false, error: `Couldn't load that page: ${err instanceof Error ? err.message : String(err)}` };
  }
}
