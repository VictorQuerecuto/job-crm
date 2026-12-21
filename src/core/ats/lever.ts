import type { AtsClient, BoardFetch, NormalizedJob } from "./types";

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  categories?: { location?: string | null; allLocations?: string[] | null } | null;
  workplaceType?: string | null;
  createdAt?: number | null;
  description?: string | null;
  lists?: Array<{ text?: string | null; content?: string | null }> | null;
  additional?: string | null;
}

/** Lever slugs are case-sensitive, so the slug is used exactly as stored. */
export const boardUrl = (slug: string) => `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;

export const lever: AtsClient = {
  async fetchBoard(http, slug): Promise<BoardFetch> {
    try {
      const res = await http.get(boardUrl(slug));
      if (res.status !== 200) return { ok: false, error: `HTTP ${res.status}` };
      const body = JSON.parse(res.body) as unknown;
      if (!Array.isArray(body)) return { ok: false, error: "response is not a postings array" };
      return { ok: true, jobs: (body as LeverPosting[]).map(normalize) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
};

function normalize(posting: LeverPosting): NormalizedJob {
  const all = posting.categories?.allLocations?.map((l) => l.trim()).filter(Boolean) ?? [];
  const location = all.length > 0 ? all.join(" • ") : (posting.categories?.location?.trim() ?? "");
  return {
    atsJobId: posting.id,
    title: posting.text.trim(),
    location,
    remote: posting.workplaceType === "remote" || /\bremote\b/i.test(location),
    url: posting.hostedUrl,
    description: fullDescription(posting),
    postedAt: posting.createdAt ? new Date(posting.createdAt) : null,
  };
}

/** Lever splits a posting into an intro, titled lists and a closing section. */
function fullDescription(posting: LeverPosting): string {
  const lists = (posting.lists ?? []).map(
    (list) => `<h3>${list.text ?? ""}</h3><ul>${list.content ?? ""}</ul>`,
  );
  return [posting.description ?? "", ...lists, posting.additional ?? ""].filter(Boolean).join("\n");
}
