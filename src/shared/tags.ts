/** Letterboxd separates tags with commas, so a tag can't contain one. */
export function splitTags(input: string): string[] {
  return input
    .split(/[,\r\n]+/)
    .map((tag) => tag.trim().replace(/\s+/g, " "))
    .filter(Boolean);
}

const key = (tag: string) => tag.toLocaleLowerCase("en-US");

/** Add tags in order, ignoring any already present in a different case. */
export function addTags(existing: string[], input: string): string[] {
  const result = [...existing];
  const seen = new Set(existing.map(key));
  for (const tag of splitTags(input)) {
    if (seen.has(key(tag))) continue;
    seen.add(key(tag));
    result.push(tag);
  }
  return result;
}

/** Known tags that match what's typed, prefix matches first, minus ones already used. */
export function suggestTags(known: string[], used: string[], typed: string, limit = 6): string[] {
  const query = key(typed.trim());
  if (!query) return [];
  const usedKeys = new Set(used.map(key));
  const matches = known.filter((tag) => key(tag).includes(query) && !usedKeys.has(key(tag)));
  const isPrefix = (tag: string) => key(tag).startsWith(query);
  return [...matches.filter(isPrefix), ...matches.filter((t) => !isPrefix(t))].slice(0, limit);
}
