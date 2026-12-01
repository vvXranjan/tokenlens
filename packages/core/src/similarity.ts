/**
 * Deterministic text similarity for loop detection: Jaccard overlap of
 * character trigrams after normalizing case, punctuation and whitespace. No embeddings,
 * so results are reproducible and cheap enough to run on every step.
 */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trigrams(text: string): Set<string> {
  const t = normalizeText(text);
  const grams = new Set<string>();
  if (t.length === 0) return grams;
  if (t.length < 3) {
    grams.add(t);
    return grams;
  }
  for (let i = 0; i <= t.length - 3; i++) grams.add(t.slice(i, i + 3));
  return grams;
}

/** 1 for identical text (after normalizing), 0 for nothing in common. */
export function textSimilarity(a: string, b: string): number {
  const ga = trigrams(a);
  const gb = trigrams(b);
  if (ga.size === 0 && gb.size === 0) return 1;
  if (ga.size === 0 || gb.size === 0) return 0;
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return shared / (ga.size + gb.size - shared);
}
