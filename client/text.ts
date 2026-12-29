export interface TextSegment {
  text: string;
  match: boolean;
}

/** Same token pattern the host timeline search uses: every whitespace-separated token, in order. */
export function queryPatternSource(query: string): string | null {
  const parts = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return parts.length > 0 ? parts.join("\\s+") : null;
}

function mergeAdjacent(segments: TextSegment[]): TextSegment[] {
  const merged: TextSegment[] = [];
  for (const segment of segments) {
    if (!segment.text) continue;
    const last = merged[merged.length - 1];
    if (last && last.match === segment.match) {
      merged[merged.length - 1] = { text: last.text + segment.text, match: last.match };
    } else {
      merged.push(segment);
    }
  }
  return merged;
}

export function highlightSegments(text: string, query: string): TextSegment[] {
  const source = queryPatternSource(query);
  if (!source) return [{ text, match: false }];
  const regex = new RegExp(source, "giu");
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(regex)) {
    if (!match[0]) continue;
    const index = match.index ?? 0;
    if (index > cursor) segments.push({ text: text.slice(cursor, index), match: false });
    segments.push({ text: match[0], match: true });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return mergeAdjacent(segments.length > 0 ? segments : [{ text, match: false }]);
}

/** A short window of `text` around the first query match, with every match inside it highlighted. */
export function snippetSegments(text: string, query: string, radius = 42): TextSegment[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const fallback = normalized.length > radius * 3 ? `${normalized.slice(0, radius * 3)}…` : normalized;
  const source = queryPatternSource(query);
  if (!source) return [{ text: fallback, match: false }];
  const first = new RegExp(source, "iu").exec(normalized);
  if (!first) return [{ text: fallback, match: false }];
  const start = Math.max(0, first.index - radius);
  const end = Math.min(normalized.length, first.index + first[0].length + radius);
  const segments = highlightSegments(normalized.slice(start, end), query);
  if (start > 0) segments.unshift({ text: "…", match: false });
  if (end < normalized.length) segments.push({ text: "…", match: false });
  return mergeAdjacent(segments);
}

export function matchesQueryLocally(
  query: string,
  fields: readonly (string | null | undefined)[],
): boolean {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;
  const haystack = fields
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join("\n")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}
