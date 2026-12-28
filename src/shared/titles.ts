/** A title reduced to its letters and digits, so accents, case and punctuation don't matter. */
export function titleKey(title: string): string {
  const key = title
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, "");
  return key || title.trim();
}
