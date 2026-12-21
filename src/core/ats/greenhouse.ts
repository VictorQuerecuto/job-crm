import type { AtsClient, BoardFetch, NormalizedJob } from "./types";
import { decodeHtmlEntities } from "./html";

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string | null } | null;
  content?: string | null;
  first_published?: string | null;
  updated_at?: string | null;
}

export const boardUrl = (slug: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;

export const greenhouse: AtsClient = {
  async fetchBoard(http, slug): Promise<BoardFetch> {
    try {
      const res = await http.get(boardUrl(slug));
      if (res.status !== 200) return { ok: false, error: `HTTP ${res.status}` };
      const body = JSON.parse(res.body) as { jobs?: GreenhouseJob[] };
      if (!Array.isArray(body.jobs)) return { ok: false, error: "response has no jobs array" };
      return { ok: true, jobs: body.jobs.map(normalize) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
};

function normalize(job: GreenhouseJob): NormalizedJob {
  const location = job.location?.name?.trim() ?? "";
  const posted = job.first_published ?? job.updated_at;
  return {
    atsJobId: String(job.id),
    title: job.title.trim(),
    location,
    remote: /\bremote\b/i.test(location),
    url: job.absolute_url,
    // Greenhouse returns the description as entity-escaped HTML.
    description: decodeHtmlEntities(job.content ?? ""),
    postedAt: posted ? new Date(posted) : null,
  };
}
