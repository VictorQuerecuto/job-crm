import type { HttpClient } from "../ports";

/** One posting from any ATS, normalized into the shape the core stores. */
export interface NormalizedJob {
  atsJobId: string;
  title: string;
  location: string;
  remote: boolean;
  url: string;
  description: string;
  postedAt: Date | null;
}

export type BoardFetch =
  | { ok: true; jobs: NormalizedJob[] }
  | { ok: false; error: string };

/** Fetches one public job board. Never throws: failures come back as `ok: false`. */
export interface AtsClient {
  fetchBoard(http: HttpClient, slug: string): Promise<BoardFetch>;
}
