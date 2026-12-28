import { hasEarlierWatch, isCalendarDate } from "./dates";
import { isValidRating } from "./rating";
import type { Draft, Settings, WatchOption } from "./types";

export const MAX_REVIEW_LENGTH = 100_000;

export function defaultDraft(input: {
  watchOptions: WatchOption[];
  letterboxdDates: string[];
  rating: number | null;
  settings: Settings;
}): Draft {
  const latest = input.watchOptions.find((o) => o.kind === "played")?.date ?? null;
  return {
    addToDiary: latest !== null,
    watchDate: latest,
    rewatch: hasEarlierWatch(latest, input.watchOptions, input.letterboxdDates),
    rewatchTouched: false,
    rating: input.rating,
    like: false,
    review: "",
    spoilers: false,
    tags: input.settings.tagEnabled ? [input.settings.tagName] : [],
  };
}

/** Change the date, keeping "watched before" in step until the user has set it by hand. */
export function withDate(
  draft: Draft,
  date: string | null,
  known: { watchOptions: WatchOption[]; letterboxdDates: string[] },
): Draft {
  return {
    ...draft,
    addToDiary: true,
    watchDate: date,
    rewatch: draft.rewatchTouched
      ? draft.rewatch
      : hasEarlierWatch(date, known.watchOptions, known.letterboxdDates),
  };
}

/** Why a draft can't be saved to the batch, or null when it can. */
export function draftProblem(draft: Draft, today: string): string | null {
  if (draft.addToDiary) {
    if (!draft.watchDate) return "Pick a watch date, or choose “No date”.";
    if (!isCalendarDate(draft.watchDate)) return "That watch date isn't a real date.";
    if (draft.watchDate > today) return "The watch date is in the future.";
  }
  if (draft.rating !== null && !isValidRating(draft.rating)) {
    return "Ratings go from half a star to five stars.";
  }
  if (draft.review.length > MAX_REVIEW_LENGTH) {
    return `Reviews can be up to ${MAX_REVIEW_LENGTH.toLocaleString("en-US")} characters.`;
  }
  return null;
}
