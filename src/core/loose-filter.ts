import type { NormalizedJob } from "./ats/types";
import type { Settings } from "./settings";

/**
 * The loose filter decides which fetched Jobs get stored at all. It is
 * deliberately permissive: the Feed's own filters narrow things further.
 * Pass = (US, Remote-US or Florida location) AND (engineering/developer-like title).
 *
 * The title keywords and any extra location terms are a Setting
 * (LooseFilterConfig); the US-location rules themselves live here.
 */

export interface LooseFilterConfig {
  /** A title must contain one of these words or phrases (case-insensitive, whole words). */
  titleInclude: string[];
  /** …and none of these. */
  titleExclude: string[];
  /** Extra location terms that count as US on top of the built-in rules (e.g. "San Juan"). */
  extraLocations: string[];
}

export const DEFAULT_LOOSE_FILTER: LooseFilterConfig = {
  titleInclude: [
    "engineer",
    "engineering",
    "developer",
    "programmer",
    "software",
    "swe",
    "sre",
    "devops",
    "full stack",
    "full-stack",
    "fullstack",
    "front end",
    "front-end",
    "frontend",
    "back end",
    "back-end",
    "backend",
  ],
  titleExclude: ["recruiter", "recruiting", "recruitment", "assistant", "sales", "account executive"],
  extraLocations: [],
};

/** The loose-filter Setting, with defaults for anything never saved. */
export function loadLooseFilterConfig(settings: Settings): LooseFilterConfig {
  return { ...DEFAULT_LOOSE_FILTER, ...settings.read("looseFilter", {}) };
}

/** Trims, drops blanks and case-insensitive duplicates (keeping the first spelling). */
export function cleanTerms(terms: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of terms) {
    const term = raw.trim();
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
  }
  return out;
}

export function passesLooseFilter(
  job: Pick<NormalizedJob, "title" | "location">,
  config: LooseFilterConfig = DEFAULT_LOOSE_FILTER,
): boolean {
  return isUsLocation(job.location, config.extraLocations) && isEngineeringTitle(job.title, config);
}

function isEngineeringTitle(title: string, config: LooseFilterConfig): boolean {
  return containsAny(title, config.titleInclude) && !containsAny(title, config.titleExclude);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word (or whole-phrase), case-insensitive match of any term. */
function containsAny(text: string, terms: string[]): boolean {
  const cleaned = cleanTerms(terms);
  if (cleaned.length === 0) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${cleaned.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
  LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

const STATE_NAMES = Object.values(STATES);

/** Major US cities often written without a state. */
const US_CITIES = [
  "New York City", "NYC", "Brooklyn", "Manhattan", "San Francisco", "SF Bay Area", "Bay Area", "Silicon Valley",
  "Los Angeles", "San Diego", "San Jose", "Palo Alto", "Mountain View", "Menlo Park", "Sunnyvale", "Oakland",
  "Sacramento", "Seattle", "Redmond", "Bellevue", "Portland", "Boston", "Chicago", "Austin", "Dallas", "Houston",
  "San Antonio", "Denver", "Boulder", "Phoenix", "Salt Lake City", "Las Vegas", "Atlanta", "Miami", "Orlando",
  "Tampa", "Jacksonville", "Philadelphia", "Pittsburgh", "Washington DC", "Washington, D.C.", "Baltimore",
  "Raleigh", "Durham", "Charlotte", "Nashville", "Minneapolis", "Detroit", "St. Louis", "Kansas City",
  "Columbus", "Cincinnati", "Cleveland", "Indianapolis", "Milwaukee",
];

/**
 * Many two-letter state codes are also country codes (ISO 3166), and "Georgia"
 * is also a country. After a well-known foreign city they mean the country, so
 * "Berlin, DE" isn't Delaware.
 */
const FOREIGN_CITIES = [
  "Berlin", "Munich", "München", "Hamburg", "Frankfurt", "Cologne", "Köln", "Stuttgart", "Düsseldorf",
  "Bangalore", "Bengaluru", "Mumbai", "Delhi", "New Delhi", "Hyderabad", "Pune", "Chennai", "Gurgaon",
  "Gurugram", "Noida", "Kolkata", "Ahmedabad", "Tel Aviv", "Jerusalem", "Haifa", "Herzliya", "Bogotá",
  "Bogota", "Medellín", "Medellin", "Cali", "Buenos Aires", "Córdoba", "Cordoba", "Rosario", "Jakarta",
  "Bandung", "Toronto", "Vancouver", "Montreal", "Montréal", "Ottawa", "Calgary", "Edmonton", "Waterloo",
  "Tirana", "Baku", "Casablanca", "Rabat", "Chisinau", "Valletta", "Panama City", "Tunis", "Ulaanbaatar",
  "Tbilisi", "Batumi", "Vientiane", "Khartoum", "Niamey", "Libreville",
];

const US_TOKEN = /\b(?:United States|USA)\b|\bU\.S\.(?:A\.?)?|(?<![A-Za-z])US(?![A-Za-z])/;
/** "TX", "TX 78701" — a state code as a whole location segment, upper case only. */
const STATE_SEGMENT = /^([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/;
const PART_SEPARATOR = /\s*(?:;|\||\n|\s\/\s|\sor\s|\s&\s)\s*/;

const phrase = (terms: string[]) =>
  new RegExp(`(?<![\\p{L}])(?:${terms.map(escapeRegExp).join("|")})(?![\\p{L}])`, "iu");
const STATE_NAME = phrase(STATE_NAMES);
const US_CITY = phrase(US_CITIES);
const FOREIGN_CITY = phrase(FOREIGN_CITIES);

/**
 * True when the location names somewhere in the US: "United States"/"USA"/"US",
 * a full state name, a major US city, or "City, ST" with an upper-case state code.
 * Multi-location strings ("London, UK; New York, NY") pass if any part does.
 * Bare "Remote" and "Americas"/"Latin America" don't count on their own.
 */
export function isUsLocation(location: string, extraLocations: string[] = []): boolean {
  const extra = cleanTerms(extraLocations);
  const extraMatch = extra.length > 0 ? phrase(extra) : null;
  return location
    .split(PART_SEPARATOR)
    .some((part) => (extraMatch?.test(part) ?? false) || isUsPart(part));
}

function isUsPart(part: string): boolean {
  if (US_TOKEN.test(part)) return true;
  const segments = part.split(",").map((s) => s.trim()).filter(Boolean);
  const city = segments[0] ?? "";
  const foreign = FOREIGN_CITY.test(city);
  if (!foreign && (US_CITY.test(part) || STATE_NAME.test(part))) return true;
  // "City, ST" or "City, ST, US". A third segment naming another country means ST wasn't a state.
  if (segments.length < 2 || segments.length > 3) return false;
  const code = STATE_SEGMENT.exec(segments[1]!)?.[1];
  if (!code || !STATES[code]) return false;
  if (segments.length === 3 && !US_TOKEN.test(segments[2]!)) return false;
  return !foreign;
}

const FLORIDA_CITIES = ["Orlando", "Miami", "Tampa", "Jacksonville", "Fort Lauderdale", "St. Petersburg", "Boca Raton"];
const FLORIDA = new RegExp(`${phrase(["Florida", ...FLORIDA_CITIES]).source}|,\\s*FL\\b`, "iu");

/** True when the location is in Florida (by name, "FL" code or a major Florida city). */
export function isFloridaLocation(location: string): boolean {
  return FLORIDA.test(location);
}
