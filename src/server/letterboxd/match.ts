import type { UncertainMatch } from "../../shared/types";

/**
 * Works out which Letterboxd films are which Plex films. Only an ID, or an exact title and
 * year, counts as a match. Films that are merely similar are reported as uncertain.
 *
 * TODO: once Letterboxd API access is approved, settle uncertain films by looking them up
 * by TMDB ID. If it isn't approved, ask the user instead.
 */

export interface PlexFilm {
  id: number;
  title: string;
  titleKey: string;
  year: number | null;
  tmdbId: number | null;
}

export interface LetterboxdFilm {
  filmKey: string;
  title: string;
  titleKey: string;
  year: number | null;
  tmdbId: number | null;
  uri: string | null;
}

export const toFilmKey = (titleKey: string, year: number | null) => `${titleKey}|${year ?? ""}`;

export function matchFilms(plex: PlexFilm[], letterboxd: LetterboxdFilm[]) {
  /** Letterboxd film key to Plex film ID. */
  const matches = new Map<string, number>();
  const idsDisagree = (movie: PlexFilm, film: LetterboxdFilm) =>
    movie.tmdbId !== null && film.tmdbId !== null && movie.tmdbId !== film.tmdbId;

  const byTmdb = new Map(plex.flatMap((m) => (m.tmdbId === null ? [] : [[m.tmdbId, m] as const])));
  const byKey = Map.groupBy(plex, (m) => toFilmKey(m.titleKey, m.year));

  for (const film of letterboxd) {
    const byId = film.tmdbId === null ? undefined : byTmdb.get(film.tmdbId);
    const exact = (film.year === null ? [] : (byKey.get(film.filmKey) ?? [])).filter((m) => !idsDisagree(m, film));
    const found = byId ?? (exact.length === 1 ? exact[0] : undefined);
    if (found) matches.set(film.filmKey, found.id);
  }

  const taken = new Set(matches.values());
  const open = letterboxd.filter((f) => !matches.has(f.filmKey)).map((film) => ({ film, pairs: pairsOf(film.titleKey) }));
  const uncertain: UncertainMatch[] = [];
  for (const movie of plex) {
    if (taken.has(movie.id)) continue;
    const pairs = pairsOf(movie.titleKey);
    const candidates = open
      .filter(({ film }) => !idsDisagree(movie, film))
      .map(({ film, pairs: other }) => ({ film, score: similarity(movie, pairs, film, other) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    if (candidates.length === 0) continue;
    uncertain.push({
      movie: { id: movie.id, title: movie.title, year: movie.year },
      candidates: candidates.map(({ film }) => ({ title: film.title, year: film.year, uri: film.uri })),
    });
  }
  return { matches, uncertain };
}

function pairsOf(key: string): Set<string> {
  return new Set(Array.from({ length: Math.max(0, key.length - 1) }, (_, i) => key.slice(i, i + 2)));
}

/** How alike two films look, only to decide which are uncertain. Zero means unrelated. */
function similarity(movie: PlexFilm, a: Set<string>, film: LetterboxdFilm, b: Set<string>): number {
  const apart = movie.year === null || film.year === null ? 0 : Math.abs(movie.year - film.year);
  if (movie.titleKey === film.titleKey) return apart <= 3 ? 3 - apart / 10 : 0;
  // Without both years, a partly matching title says too little.
  if (movie.year === null || film.year === null || apart > 1) return 0;
  const [short, long] = [movie.titleKey, film.titleKey].sort((x, y) => x.length - y.length) as [string, string];
  if (short.length >= 5 && (long.startsWith(short) || long.endsWith(short))) return 2 - apart / 10;
  let shared = 0;
  for (const pair of a) if (b.has(pair)) shared++;
  const score = (2 * shared) / (a.size + b.size || 1);
  return score >= 0.8 ? score : 0;
}
