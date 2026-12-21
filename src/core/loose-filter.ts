import type { NormalizedJob } from "./ats/types";

/**
 * The loose filter decides which fetched Jobs get stored at all. It is
 * deliberately permissive: the Feed's own filters narrow things further.
 * Pass = (US, Remote-US or Florida location) AND (engineering/developer-like title).
 */

const US_STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";

const US_LOCATION = new RegExp(
  [
    String.raw`\bUnited States\b`,
    String.raw`\bU\.?S\.?A?\b`,
    String.raw`\bAmericas?\b`,
    String.raw`\bFlorida\b`,
    String.raw`,\s*(?:${US_STATES})\b`,
    String.raw`^\s*remote\s*$`,
  ].join("|"),
  "i",
);

const ENGINEERING_TITLE =
  /\b(engineer(?:ing)?|developer|programmer|software|swe|sre|devops|full[- ]?stack|front[- ]?end|back[- ]?end)\b/i;

const NON_ENGINEERING_TITLE = /\b(recruit\w*|assistant|sales|account executive)\b/i;

export function passesLooseFilter(job: Pick<NormalizedJob, "title" | "location">): boolean {
  return isUsLocation(job.location) && isEngineeringTitle(job.title);
}

function isUsLocation(location: string): boolean {
  return US_LOCATION.test(location);
}

function isEngineeringTitle(title: string): boolean {
  return ENGINEERING_TITLE.test(title) && !NON_ENGINEERING_TITLE.test(title);
}
