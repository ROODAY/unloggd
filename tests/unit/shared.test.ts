import { describe, expect, it } from "vitest";
import { buildWatchOptions, findUncertainPlays, hasEarlierWatch, isCalendarDate, toLocalDate } from "../../src/shared/dates";
import { defaultDraft, draftProblem, withDate } from "../../src/shared/draft";
import { isValidRating, plexRatingToStars } from "../../src/shared/rating";
import { addTags, suggestTags } from "../../src/shared/tags";

const at = (iso: string) => Date.parse(iso) / 1000;

describe("time zones", () => {
  it("puts a late-night watch on the local day", () => {
    const watch = at("2026-12-21T04:40:00Z");
    expect(toLocalDate(watch, "America/New_York")).toBe("2026-12-20");
    expect(toLocalDate(watch, "UTC")).toBe("2026-12-21");
    expect(toLocalDate(at("2026-12-20T20:00:00Z"), "Asia/Tokyo")).toBe("2026-12-21");
  });

  it("follows daylight saving changes", () => {
    // New York is UTC-4 in July and UTC-5 in January.
    expect(toLocalDate(at("2026-07-10T04:30:00Z"), "America/New_York")).toBe("2026-07-10");
    expect(toLocalDate(at("2026-01-10T04:30:00Z"), "America/New_York")).toBe("2026-01-09");
  });

  it("handles midnight and half-hour offsets", () => {
    expect(toLocalDate(at("2026-01-01T00:00:00Z"), "UTC")).toBe("2026-01-01");
    expect(toLocalDate(at("2026-01-01T18:29:59Z"), "Asia/Kolkata")).toBe("2026-01-01");
    expect(toLocalDate(at("2026-01-01T18:30:00Z"), "Asia/Kolkata")).toBe("2026-01-02");
  });

  it("rejects dates that don't exist", () => {
    expect(isCalendarDate("2024-02-29")).toBe(true);
    for (const bad of ["2026-02-29", "2026-13-01", "2026-1-1", ""]) expect(isCalendarDate(bad)).toBe(false);
  });
});

const play = (iso: string, certain = true) => ({ viewedAt: at(iso), certain });

describe("watch options", () => {
  it("lists each local day once, most recent first", () => {
    const plays = ["2026-11-08T14:30:00Z", "2025-01-02T12:00:00Z", "2026-11-08T23:30:00Z"].map((iso) => play(iso));
    expect(buildWatchOptions(plays, null, "America/New_York")).toEqual([
      { date: "2026-11-08", kind: "played" },
      { date: "2025-01-02", kind: "played" },
    ]);
    // The same two November plays fall on different days in Tokyo.
    expect(buildWatchOptions(plays, null, "Asia/Tokyo")).toHaveLength(3);
  });

  it("offers the last-viewed date only without play history, and never as certain", () => {
    const marked = at("2026-11-30T18:20:00Z");
    expect(buildWatchOptions([], marked, "UTC")).toEqual([{ date: "2026-11-30", kind: "unsure" }]);
    expect(buildWatchOptions([play("2026-01-01T12:00:00Z")], marked, "UTC")).toHaveLength(1);
    const both = [play("2026-01-01T12:00:00Z", false), play("2026-01-01T20:00:00Z")];
    expect(buildWatchOptions(both, null, "UTC")).toEqual([{ date: "2026-01-01", kind: "played" }]);
    expect(buildWatchOptions([], null, "UTC")).toEqual([]);
  });
});

describe("plays that can't all be real", () => {
  const film = (movieId: number, iso: string, runtime: number | null = 7200) => ({ movieId, viewedAt: at(iso), runtime });
  const uncertain = (plays: ReturnType<typeof film>[]) => [...findUncertainPlays(plays)].map((p) => p.movieId).sort();

  it("flags films marked in bulk, but not a double feature", () => {
    expect(uncertain([film(1, "2023-12-17T04:14:01Z"), film(2, "2023-12-17T04:14:02Z"), film(3, "2023-12-17T04:14:03Z")])).toEqual([1, 2, 3]);
    expect(uncertain([film(1, "2026-01-01T20:00:00Z"), film(2, "2026-01-01T21:55:00Z")])).toEqual([]);
    expect(uncertain([film(1, "2026-01-01T20:00:00Z"), film(2, "2026-01-01T20:30:00Z", 900)])).toEqual([]);
  });

  it("ignores repeats of the same film, and looks past them", () => {
    expect(uncertain([film(1, "2026-01-01T20:00:00Z"), film(1, "2026-01-01T20:10:00Z")])).toEqual([]);
    const plays = [film(1, "2026-01-01T20:00:00Z"), film(2, "2026-01-01T20:10:00Z"), film(2, "2026-01-01T20:11:00Z")];
    expect(findUncertainPlays(plays).size).toBe(3);
  });
});

describe("watched before", () => {
  const options = [
    { date: "2026-12-13", kind: "played" as const },
    { date: "2025-02-14", kind: "played" as const },
  ];
  const known = { watchOptions: options, letterboxdDates: [] };
  const settings = { timeZone: "UTC", tagEnabled: true, tagName: "unlogged", rewatchOffers: true, letterboxdUser: null };

  it("is on only when an earlier watch is known", () => {
    expect(hasEarlierWatch("2026-12-13", options, [])).toBe(true);
    expect(hasEarlierWatch("2025-02-14", options, [])).toBe(false);
    expect(hasEarlierWatch("2025-02-14", options, ["2024-01-01"])).toBe(true);
    expect(hasEarlierWatch(null, options, ["2024-01-01"])).toBe(false);
  });

  it("follows the date until set by hand", () => {
    const draft = defaultDraft({ ...known, rating: null, settings });
    expect(draft).toMatchObject({ watchDate: "2026-12-13", rewatch: true, tags: ["unlogged"] });
    expect(withDate(draft, "2025-02-14", known).rewatch).toBe(false);
    const byHand = { ...draft, rewatch: true, rewatchTouched: true };
    expect(withDate(byHand, "2025-02-14", known).rewatch).toBe(true);
  });

  it("does not prefill a marked-watched date", () => {
    const draft = defaultDraft({
      watchOptions: [{ date: "2026-11-30", kind: "unsure" }],
      letterboxdDates: [],
      rating: null,
      settings: { ...settings, tagEnabled: false },
    });
    expect(draft).toMatchObject({ addToDiary: false, watchDate: null, rewatch: false, tags: [] });
    expect(draftProblem(draft, "2026-12-28")).toBeNull();
  });

  it("explains what stops a save", () => {
    const draft = defaultDraft({ ...known, rating: null, settings });
    expect(draftProblem(draft, "2026-12-13")).toBeNull();
    expect(draftProblem(draft, "2026-12-12")).toMatch(/future/);
    expect(draftProblem({ ...draft, watchDate: null }, "2026-12-28")).toMatch(/Pick a watch date/);
    expect(draftProblem({ ...draft, rating: 3.3 }, "2026-12-28")).toMatch(/half a star/);
  });
});

describe("ratings", () => {
  it("converts Plex's 0-10 scale to half stars", () => {
    const cases: [number | null, number | null][] = [[10, 5], [7, 3.5], [1, 0.5], [8.6, 4.5], [0.2, 0.5], [0, null], [null, null], [12, 5]];
    for (const [plex, stars] of cases) expect(plexRatingToStars(plex)).toBe(stars);
  });

  it("accepts only half steps", () => {
    expect([0.5, 3, 4.5, 5].every(isValidRating)).toBe(true);
    expect([0, 0.25, 5.5, NaN].some(isValidRating)).toBe(false);
  });
});

describe("tags", () => {
  it("splits on commas, trims and ignores repeats in another case", () => {
    expect(addTags(["Plex"], " plex , été,  film   club ,, ")).toEqual(["Plex", "été", "film club"]);
  });

  it("suggests prefix matches first and leaves out used tags", () => {
    expect(suggestTags(["comfort film", "film club", "film noir"], ["Film Noir"], "FILM")).toEqual(["film club", "comfort film"]);
    expect(suggestTags(["plex"], [], " ")).toEqual([]);
  });
});
