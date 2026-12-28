import { isCalendarDate } from "../../shared/dates";
import { isValidRating } from "../../shared/rating";
import type { LetterboxdEntry } from "./export";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text: string): string {
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(text.trim());
  if (cdata) return cdata[1]!;
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Reads the diary entries and reviews in a member's public RSS feed. Lists are left out. */
export function parseFeed(xml: string): LetterboxdEntry[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const read = (tag: string) => {
      const found = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(item!);
      return found ? decodeXml(found[1]!) : null;
    };
    const title = read("letterboxd:filmTitle");
    if (!title) return [];
    const date = read("letterboxd:watchedDate");
    const rating = Number(read("letterboxd:memberRating"));
    const link = read("link");
    return [
      {
        title,
        year: Number(read("letterboxd:filmYear")) || null,
        tmdbId: Number(read("tmdb:movieId")) || null,
        uri: link?.startsWith("https://letterboxd.com/") ? link : null,
        watchedDate: date && isCalendarDate(date) ? date : null,
        rating: isValidRating(rating) ? rating : null,
      },
    ];
  });
}

export const isMemberName = (name: string) => /^[A-Za-z0-9_]{1,40}$/.test(name);

export class FeedError extends Error {}

export async function fetchFeed(member: string, base = "https://letterboxd.com"): Promise<LetterboxdEntry[]> {
  let response: Response;
  try {
    response = await fetch(`${base}/${member.toLowerCase()}/rss/`, {
      headers: { "User-Agent": "Unlogged" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new FeedError("Couldn't reach Letterboxd to read your feed.");
  }
  if (response.status === 404) throw new FeedError(`Letterboxd has no public feed for “${member}”.`);
  if (!response.ok) throw new FeedError(`Letterboxd answered ${response.status} when asked for your feed.`);
  return parseFeed(await response.text());
}
