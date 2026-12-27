/**
 * The distinct lower-case words of a text, for search: "Hello, #React world" → ["hello", "react", "world"].
 * Stored next to the text and indexed, so MongoDB can jump to a word instead of reading every post.
 */
export function searchWords(...texts: string[]): string[] {
  const words = texts.flatMap((t) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return [...new Set(words.map((w) => w.slice(0, 40)))];
}

/** Every word typed must start a word in the text. `^` lets the index jump to the right place. */
export function wordsFilter(query: string) {
  // Words hold only letters and digits, so there is nothing left to escape in the pattern.
  const typed = searchWords(query).slice(0, 8);
  return typed.length ? { $and: typed.map((w) => ({ words: { $regex: `^${w}` } })) } : null;
}
