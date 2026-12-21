import { decodeHtmlEntities } from "./ats/html";

/**
 * Fit score: a free, local, deterministic 0–100 measure of how well a Job's
 * title and description overlap with weighted keywords from the master
 * profile plus the user's own keyword list. No LLM, no network.
 */

export interface Keyword {
  term: string;
  weight: number;
}

/** Weight given to every term on the user's editable keyword list. */
export const CUSTOM_KEYWORD_WEIGHT = 3;
/** A keyword found in the title counts this much extra on top of its weight. */
const TITLE_BONUS = 0.5;
/** Fraction of the total keyword weight a posting must hit to score 100. */
const FULL_MARKS_SHARE = 0.3;
/** Floor for the full-marks target so a tiny keyword list can't make 100 trivial. */
const MIN_FULL_MARKS = 6;

/**
 * Builds weighted keywords from a master-profile markdown file. Terms come
 * from the bullet lists under headings that mention "skill"; sections whose
 * heading says "not claimed" are ignored entirely. A term mentioned again in
 * the rest of the profile (experience bullets) weighs more, up to 3.
 */
export function profileKeywords(markdown: string): Keyword[] {
  const sections = splitSections(markdown).filter((s) => !/not claimed/i.test(s.heading));
  const skillLines = sections.filter((s) => /skill/i.test(s.heading)).flatMap((s) => s.lines);
  const otherText = normalize(
    sections
      .filter((s) => !/skill/i.test(s.heading))
      .flatMap((s) => s.lines)
      .join("\n"),
  );

  const terms = new Map<string, string>();
  for (const line of skillLines) {
    const bullet = line.match(/^\s*[-*]\s+(.*)$/)?.[1];
    if (!bullet) continue;
    const list = bullet.includes(":") ? bullet.slice(bullet.indexOf(":") + 1) : bullet;
    for (const term of splitTerms(list)) {
      const key = term.toLowerCase();
      if (!terms.has(key)) terms.set(key, term);
    }
  }

  return [...terms.values()].map((term) => ({
    term,
    weight: 1 + Math.min(2, countMatches(otherText, term)),
  }));
}

/** Merges profile keywords with the user's list; a custom term overrides a profile term's weight. */
export function combineKeywords(profile: Keyword[], custom: string[]): Keyword[] {
  const merged = new Map(profile.map((k) => [k.term.toLowerCase(), k]));
  for (const raw of custom) {
    const term = raw.trim();
    if (term) merged.set(term.toLowerCase(), { term, weight: CUSTOM_KEYWORD_WEIGHT });
  }
  return [...merged.values()];
}

export function fitScore(keywords: Keyword[], job: { title: string; description: string }): number {
  const total = keywords.reduce((sum, k) => sum + k.weight, 0);
  if (total === 0) return 0;
  const title = normalize(job.title);
  const body = normalize(`${job.title}\n${stripHtml(job.description)}`);
  let hit = 0;
  for (const k of keywords) {
    if (countMatches(body, k.term) === 0) continue;
    hit += k.weight * (countMatches(title, k.term) > 0 ? 1 + TITLE_BONUS : 1);
  }
  const fullMarks = Math.max(MIN_FULL_MARKS, total * FULL_MARKS_SHARE);
  return Math.round(100 * Math.min(1, hit / fullMarks));
}

function splitSections(markdown: string): Array<{ heading: string; lines: string[] }> {
  const sections: Array<{ heading: string; lines: string[] }> = [{ heading: "", lines: [] }];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^#{1,6}\s+(.*)$/)?.[1];
    if (heading !== undefined) sections.push({ heading, lines: [] });
    else sections.at(-1)!.lines.push(line);
  }
  return sections;
}

/**
 * "AWS (Lambda, S3), Jenkins CI/CD, JSON/XML/CSV" → AWS, Lambda, S3, Jenkins CI/CD, JSON, XML, CSV.
 * Parenthetical items are kept only when they look like names (capitalised or with a digit),
 * so "(coding, tests, …)" descriptions don't become keywords.
 */
function splitTerms(list: string): string[] {
  const terms: string[] = [];
  const withoutParens = list.replace(/\(([^)]*)\)/g, (_, inner: string) => {
    for (const item of inner.split(",")) {
      const t = item.trim();
      if (/^[A-Z0-9]/.test(t)) terms.push(...splitSlashes(t));
    }
    return "";
  });
  for (const item of withoutParens.split(/[,;]/)) terms.push(...splitSlashes(item.replace(/[*_`]/g, "").trim()));
  return terms.filter((t) => t.length > 0);
}

/** "JSON/XML/CSV" → three terms, but "CI/CD" (short parts) and "Jenkins CI/CD" (has spaces) stay whole. */
function splitSlashes(term: string): string[] {
  if (!term.includes("/") || /\s/.test(term)) return [term];
  const parts = term.split("/");
  return parts.every((p) => p.length >= 3) ? parts : [term];
}

function stripHtml(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]*>/g, " "));
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ");
}

function countMatches(normalizedText: string, term: string): number {
  const escaped = normalize(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return normalizedText.match(new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "g"))?.length ?? 0;
}
