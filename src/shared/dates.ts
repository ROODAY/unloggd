import type { WatchOption } from "./types";

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar date (YYYY-MM-DD) of a Unix timestamp in the given time zone. */
export function toLocalDate(unixSeconds: number, timeZone: string): string {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      calendar: "gregory",
      numberingSystem: "latn",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(unixSeconds * 1000).map((p) => [p.type, p.value]),
  );
  return `${parts.year!.padStart(4, "0")}-${parts.month}-${parts.day}`;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** True for a real calendar date written as YYYY-MM-DD. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Dates to offer for a film, most recent first, one per calendar day.
 * Plex's last-viewed date is only offered when there is no play history.
 */
export function buildWatchOptions(
  playedAt: number[],
  lastViewedAt: number | null,
  timeZone: string,
): WatchOption[] {
  if (playedAt.length === 0) {
    return lastViewedAt === null ? [] : [{ date: toLocalDate(lastViewedAt, timeZone), kind: "unsure" }];
  }
  const dates = new Set(playedAt.map((at) => toLocalDate(at, timeZone)));
  return [...dates].sort().reverse().map((date) => ({ date, kind: "played" }));
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whether Plex or Letterboxd shows a watch before the selected date. */
export function hasEarlierWatch(
  selected: string | null,
  options: WatchOption[],
  letterboxdDates: string[],
): boolean {
  if (selected === null) return false;
  const known = [
    ...options.filter((o) => o.kind === "played").map((o) => o.date),
    ...letterboxdDates,
  ];
  return known.some((date) => date < selected);
}

export function formatDate(date: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}
