// Copy of apps/api/src/modules/files/fuzzySearch.ts for client-side filtering; keep the two in step.
// Forgiving file-name search: words in any order, dots/dashes/underscores count as spaces,
// small typos are tolerated, and results come back best match first.

/** Lower-cases, strips accents, and splits on anything that isn't a letter or digit. */
export function tokenize(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Levenshtein distance, giving up early once it exceeds `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]!);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** How many typos a query word of this length may contain. */
const allowedTypos = (len: number) => (len >= 7 ? 2 : len >= 4 ? 1 : 0);

/**
 * Scores one query word against one word of a name. 0 means no match.
 * exact 10 · starts with 8 · contains 6 · close typo of the word 4 · close typo of part of it 3
 */
function scoreWord(q: string, word: string): number {
  const base = scoreWordBase(q, word);
  // Tie-break: the more of the word the query covers, the better ("nana" ~ "moana" over "manager").
  return base && base < 10 ? base + Math.min(q.length / word.length, 1) * 0.9 : base;
}

function scoreWordBase(q: string, word: string): number {
  if (word === q) return 10;
  if (word.startsWith(q)) return 8;
  if (q.length >= 2 && word.includes(q)) return 6;
  const typos = allowedTypos(q.length);
  if (!typos) return 0;
  if (editDistance(q, word, typos) <= typos) return 4;
  // A typo inside a longer word, e.g. "nana" ~ "oana" inside "moana".
  for (let len = q.length - typos; len <= q.length + typos; len++) {
    if (len < 3 || len > word.length) continue;
    for (let i = 0; i + len <= word.length; i++) {
      if (editDistance(q, word.slice(i, i + len), typos) <= typos) return 3;
    }
  }
  return 0;
}

/**
 * Scores a file for a search. Every query word has to match somewhere (the name counts in
 * full, the folder path and file kind at a lower weight); returns 0 when any word misses.
 */
export function scoreFile(queryWords: string[], file: { name: string; path?: string | null; media_kind?: string | null }): number {
  if (!queryWords.length) return 0;
  const nameWords = tokenize(file.name);
  const extraWords = [...tokenize(file.path ?? ""), ...tokenize(file.media_kind ?? "")];
  let total = 0;
  for (const q of queryWords) {
    let best = 0;
    for (const w of nameWords) best = Math.max(best, scoreWord(q, w));
    if (best < 6) for (const w of extraWords) best = Math.max(best, scoreWord(q, w) * 0.5);
    if (!best) return 0;
    total += best;
  }
  // Prefer names that start with the first query word, and shorter (tighter) names.
  if (nameWords[0]?.startsWith(queryWords[0]!)) total += 5;
  return total - Math.min(nameWords.length, 30) * 0.005;
}

/** Filters and orders rows by score, best first; ties keep their incoming (newest-first) order. */
export function rankFiles<T extends { name: string; path?: string | null; media_kind?: string | null }>(rows: T[], query: string, limit = 200): T[] {
  const words = tokenize(query);
  if (!words.length) return [];
  return rows
    .map((row, index) => ({ row, index, score: scoreFile(words, row) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((r) => r.row);
}
