import type { FakeServer } from "./fakePlex";

export const at = (iso: string) => Date.parse(iso) / 1000;

const history = (id: number, ratingKey: string, title: string, when: string, accountID: number, extra = {}) => ({
  id, ratingKey, title, viewedAt: at(when), accountID, librarySectionID: "1", ...extra,
});

/** The user's own server, plus one a friend shares with them. */
export const sampleServers = (): FakeServer[] => [
  {
    machineId: "home",
    name: "Home",
    owned: true,
    libraries: [
      {
        key: "1",
        title: "Movies",
        movies: [
          { ratingKey: "10", title: "Paris, Texas", year: 1984, Guid: [{ id: "imdb://tt0087884" }, { id: "tmdb://655" }], viewCount: 2, lastViewedAt: at("2026-12-21T04:40:00Z"), userRating: 9, thumb: "/library/metadata/10/thumb/1700000000" },
          { ratingKey: "11", title: "La Haine", year: 1995, guid: "com.plexapp.agents.imdb://tt0113247?lang=en", viewCount: 1, lastViewedAt: at("2026-11-30T18:20:00Z") },
          { ratingKey: "12", title: "Unwatched", year: 2020, Guid: [{ id: "tmdb://1" }] },
        ],
      },
      { key: "2", title: "Home videos", agent: "com.plexapp.agents.none", movies: [{ ratingKey: "20", title: "Birthday", viewCount: 1, lastViewedAt: at("2026-10-01T00:00:00Z") }] },
      { key: "3", title: "Shows", type: "show", movies: [] },
    ],
    history: [
      history(1, "10", "Paris, Texas", "2026-12-21T04:40:00Z", 1),
      history(2, "10", "Paris, Texas", "2025-02-15T03:30:00Z", 1),
      history(3, "12", "Unwatched", "2026-12-20T00:00:00Z", 777),
      history(4, "99", "Deleted Film", "2024-05-05T12:00:00Z", 1, { originallyAvailableAt: "1999-03-01" }),
      history(5, "30", "An Episode", "2026-12-22T00:00:00Z", 1, { type: "episode", librarySectionID: "3" }),
    ],
  },
  {
    machineId: "friend",
    name: "Friend",
    owned: false,
    libraries: [
      {
        key: "1",
        title: "Films",
        movies: [
          { ratingKey: "50", title: "Paris, Texas", year: 1984, Guid: [{ id: "tmdb://655" }], viewCount: 1, lastViewedAt: at("2023-01-01T12:00:00Z"), userRating: 4 },
          { ratingKey: "51", title: "Moonlight", year: 2016, Guid: [{ id: "tmdb://376867" }], viewCount: 1, lastViewedAt: at("2026-10-31T03:20:00Z") },
        ],
      },
    ],
    history: [
      history(1, "50", "Paris, Texas", "2023-01-01T12:00:00Z", 4242),
      history(2, "51", "Moonlight", "2026-10-31T03:20:00Z", 4242),
      history(3, "51", "Moonlight", "2026-12-01T00:00:00Z", 1),
    ],
  },
];
