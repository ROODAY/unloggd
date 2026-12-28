/** Convert a Plex rating (0-10) to half stars (0.5-5). Zero and missing mean unrated. */
export function plexRatingToStars(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(5, Math.max(0.5, Math.round(value) / 2));
}

export function isValidRating(value: number): boolean {
  return value >= 0.5 && value <= 5 && Number.isInteger(value * 2);
}
