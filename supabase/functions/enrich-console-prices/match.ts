// Shared title-matching helpers for console store searches.
// Extracted from index.ts (v4) unchanged, so Nintendo and Xbox passes
// use the exact same honesty rules:
//   - exact normalized-title match wins;
//   - otherwise a UNIQUE whole-word superset is accepted
//     ("Grand Theft Auto VI" must never match "...Auto VIce City...");
//   - anything else is no match (the game honestly stays unpriced).

export function normTitle(t: string): string {
  return t.toLowerCase().replace(/[™®©]/g, "").replace(/[:–—-]/g, " ").replace(/\s+/g, " ").trim();
}

// Superset acceptance is on WHOLE WORDS only.
export function containsWords(hay: string, needle: string): boolean {
  return ` ${hay} `.includes(` ${needle} `);
}

// deno-lint-ignore no-explicit-any
export function pickDoc(docs: any[], title: string, nameOf: (d: any) => string): any | null {
  const want = normTitle(title);
  const exact = docs.find((d) => normTitle(nameOf(d)) === want);
  if (exact) return exact;
  const sup = docs.filter((d) => containsWords(normTitle(nameOf(d)), want));
  return sup.length === 1 ? sup[0] : null;
}
