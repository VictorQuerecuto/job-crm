import { describe, expect, it } from "vitest";
import { feedFiltersFromQuery, feedFiltersToQuery } from "./feed-filters";

describe("Feed filters in the URL", () => {
  it("reads comma-separated keywords, repeated locations and a day count", () => {
    expect(
      feedFiltersFromQuery({ q: "backend, platform", not: "senior,staff ", loc: ["orlando", "remote-us"], days: "7" }),
    ).toEqual({
      include: ["backend", "platform"],
      exclude: ["senior", "staff"],
      locations: ["orlando", "remote-us"],
      postedWithinDays: 7,
    });
  });

  it("ignores empty fields, unknown locations and non-positive day counts", () => {
    expect(feedFiltersFromQuery({ q: " ", not: "", loc: "mars", days: "abc" })).toEqual({});
    expect(feedFiltersFromQuery({ days: "0" })).toEqual({});
  });

  it("round-trips through a query string", () => {
    const filters = { include: ["backend"], exclude: ["senior"], locations: ["florida" as const], postedWithinDays: 3 };
    expect(feedFiltersToQuery(filters)).toBe("q=backend&not=senior&loc=florida&days=3");
    const parsed = Object.fromEntries(new URLSearchParams(feedFiltersToQuery(filters)));
    expect(feedFiltersFromQuery(parsed)).toEqual(filters);
  });
});
