// Strict parsing for CheapShark price fields — pure, offline-tested.
//
// CheapShark serves prices as STRINGS ("9.99"). Number() coercion has
// two traps that re-open the "paid game shown as FREE" bug class
// (founder rule: free ONLY when the store itself says free, i.e.
// Steam's is_free — CheapShark data can never assert free):
//   - Number("") and Number(null) are 0, so a deal row with a missing
//     price became $0, won Math.min, and the feed said FREE;
//   - a genuine "0.00" (100%-off promo artifact) was also written as
//     FREE, which only Steam's is_free may decide;
//   - Number("n/a") is NaN, and a NaN price is "!= null", so it used
//     to poison the resolver ladder and silently skip every fallback.
// Rule: a CheapShark price counts only when it is a plain positive
// decimal. Everything else is null — the resolver then falls through
// to Steam, where is_free legitimately decides free-to-play.

export function csPrice(v: unknown): number | null {
  if (typeof v !== "number" && typeof v !== "string") return null;
  const s = String(v).trim();
  if (!s || !/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Cheapest live deal from a CheapShark games?id= record's deals array.
// deno-lint-ignore no-explicit-any
export function csCheapest(deals: any): number | null {
  const arr = Array.isArray(deals) ? deals : [];
  let min: number | null = null;
  for (const d of arr) {
    const p = csPrice(d?.price);
    if (p != null && (min == null || p < min)) min = p;
  }
  return min;
}
