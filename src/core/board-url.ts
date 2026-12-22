/** A public job board on a supported ATS, identified by its slug. */
export interface BoardRef {
  ats: "greenhouse" | "lever" | "ashby";
  slug: string;
}

/** Slugs are word-ish; anything else (paths, encoded junk, file names) isn't a board. */
const SLUG = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,99}$/;
const NOT_A_SLUG = new Set(["embed", "robots.txt", "favicon.ico", "sitemap.xml", "api", "v0", "v1"]);

/**
 * Works out the ATS and slug from a board, posting, embed or API URL.
 * Greenhouse slugs are case-insensitive and normalised to lower case; Lever and
 * Ashby slugs keep their case (Lever's API is case-sensitive).
 */
export function parseBoardUrl(raw: string): BoardRef | null {
  const text = raw.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname.split("/").filter(Boolean).map(safeDecode);
  switch (host) {
    case "boards.greenhouse.io":
    case "job-boards.greenhouse.io":
      return greenhouse(path[0] === "embed" ? url.searchParams.get("for") : path[0]);
    case "boards-api.greenhouse.io":
      return path[0] === "v1" && path[1] === "boards" ? greenhouse(path[2]) : null;
    case "jobs.lever.co":
      return board("lever", path[0]);
    case "api.lever.co":
      return path[0] === "v0" && path[1] === "postings" ? board("lever", path[2]) : null;
    case "jobs.ashbyhq.com":
      return board("ashby", path[0]);
    case "api.ashbyhq.com":
      return path[0] === "posting-api" && path[1] === "job-board" ? board("ashby", path[2]) : null;
    default:
      return null;
  }
}

/** Finds the first supported board linked or embedded in a careers page's HTML. */
export function findBoardInHtml(html: string): BoardRef | null {
  const links = html
    .replace(/&amp;/g, "&")
    .matchAll(/(?:https?:)?\/\/(?:boards|job-boards|boards-api)\.greenhouse\.io\/[^\s"'<>\\]+|(?:https?:)?\/\/(?:jobs|api)\.(?:lever\.co|ashbyhq\.com)\/[^\s"'<>\\]+/g);
  for (const [link] of links) {
    const ref = parseBoardUrl(link.startsWith("//") ? `https:${link}` : link);
    if (ref) return ref;
  }
  return null;
}

/** Case-insensitive identity, used to tell whether a board is already known. */
export const boardKey = (ref: BoardRef) => `${ref.ats}/${ref.slug.toLowerCase()}`;

/** A readable Company name from a slug: "acme-corp" → "Acme Corp". */
export function nameFromSlug(slug: string): string {
  return slug
    .split(/[-_ ]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function greenhouse(slug: string | null | undefined): BoardRef | null {
  return board("greenhouse", slug?.toLowerCase());
}

function board(ats: BoardRef["ats"], slug: string | null | undefined): BoardRef | null {
  if (!slug || NOT_A_SLUG.has(slug.toLowerCase()) || !SLUG.test(slug)) return null;
  return { ats, slug };
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
