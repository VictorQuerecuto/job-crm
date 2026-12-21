import type { AtsClient, BoardFetch, NormalizedJob } from "./types";

interface AshbyJob {
  id: string;
  title: string;
  jobUrl: string;
  location?: string | null;
  secondaryLocations?: Array<{ location?: string | null }> | null;
  isListed?: boolean | null;
  isRemote?: boolean | null;
  publishedAt?: string | null;
  descriptionHtml?: string | null;
}

export const boardUrl = (slug: string) =>
  `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`;

export const ashby: AtsClient = {
  async fetchBoard(http, slug): Promise<BoardFetch> {
    try {
      const res = await http.get(boardUrl(slug));
      if (res.status !== 200) return { ok: false, error: `HTTP ${res.status}` };
      const body = JSON.parse(res.body) as { jobs?: AshbyJob[] };
      if (!Array.isArray(body.jobs)) return { ok: false, error: "response has no jobs array" };
      return { ok: true, jobs: body.jobs.filter((job) => job.isListed !== false).map(normalize) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
};

function normalize(job: AshbyJob): NormalizedJob {
  // Joined like Greenhouse's multi-location strings so the loose filter sees every location.
  const location = [job.location, ...(job.secondaryLocations ?? []).map((s) => s.location)]
    .map((l) => l?.trim())
    .filter(Boolean)
    .join(" • ");
  return {
    atsJobId: job.id,
    title: job.title.trim(),
    location,
    remote: job.isRemote === true || /\bremote\b/i.test(location),
    url: job.jobUrl,
    description: job.descriptionHtml ?? "",
    postedAt: job.publishedAt ? new Date(job.publishedAt) : null,
  };
}
