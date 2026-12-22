/** Hashtags in a post: "#React and #react" → ["react"]. */
export function extractTags(text: string): string[] {
  const tags = [...text.matchAll(/(?:^|[^\p{L}\p{N}_])#([\p{L}\p{N}_]{1,40})/gu)].map((m) => m[1]!.toLowerCase());
  return [...new Set(tags)].slice(0, 10);
}
