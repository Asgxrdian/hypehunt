// Xbox Microsoft Store (DisplayCatalog) price lookup — pure logic.
// Keyless public endpoints (budget mode), verified 2026-12-22 against
// Microsoft's own Store product schema (learn.microsoft.com, UWP
// "Data schemas for Store products") and community clients:
//   suggest: GET displaycatalog.mp.microsoft.com/v7.0/productFamilies/autosuggest
//              ?market=<CC>&languages=en-us&productFamilyNames=Games&query=<q>
//   product: GET displaycatalog.mp.microsoft.com/v7.0/products
//              ?bigIds=<ProductId>&market=<CC>&languages=en-us
// Price shape (from Microsoft's published schema):
//   Products[].DisplaySkuAvailabilities[] = { Sku, Availabilities[] }
//   Availability.OrderManagementData (object|null).Price =
//     { ListPrice: number, CurrencyCode: ISO enum, MSRP: number }   (all required)
//   Sku.Properties.IsTrial: boolean|null
//
// HOUSE RULES enforced here:
//   - never invent a price: only a ListPrice read from a purchasable,
//     non-trial SKU is returned; no match / no price => null (TBA or
//     "Out now" stays honest);
//   - free only when the store says free: ListPrice 0 is returned only
//     when MSRP is also 0 (a genuinely free product). A 0 next to a
//     non-zero MSRP (Game Pass / promo artifacts) is ignored;
//   - everything is defensive: malformed JSON returns null, never throws.
//
// This module has no Deno/Node-specific imports, so production (Deno
// edge function) and the test runner (node --experimental-strip-types)
// exercise the very same code.

import { pickDoc } from "./match.ts";

const BASE = "https://displaycatalog.mp.microsoft.com/v7.0";

export function xboxSuggestUrl(query: string, market: string): string {
  return `${BASE}/productFamilies/autosuggest?market=${encodeURIComponent(market)}` +
    `&languages=en-us&productFamilyNames=Games&query=${encodeURIComponent(query)}`;
}

export function xboxProductsUrl(bigId: string, market: string): string {
  return `${BASE}/products?bigIds=${encodeURIComponent(bigId)}` +
    `&market=${encodeURIComponent(market)}&languages=en-us`;
}

// Store ProductIds ("big ids") are short uppercase alphanumerics, e.g. 9NRX63209R7B.
const BIG_ID = /^[0-9A-Z]{10,14}$/i;

// IGDB external_games → Microsoft Store ProductId. This is the PRIMARY
// mapping (deterministic, no title search): IGDB's store sync records
// the Store product id as `uid` on rows whose external_game_source is
// 11 (Microsoft); `category` is the deprecated spelling of the same
// field and is accepted for older rows. Guards:
//   - ~7% of Microsoft rows carry an old Xbox 360 id ("xbox360…"), so
//     only big-id-shaped uids count;
//   - a game can have several Microsoft rows (editions / bundles sold
//     as products of their own): one distinct uid is taken as-is, and
//     several distinct uids go through the same confident word-boundary
//     title match as everything else — no confident pick means null and
//     the autosuggest fallback gets its turn.
// deno-lint-ignore no-explicit-any
export function pickIgdbMsStoreId(rows: any, title: string): string | null {
  const arr = Array.isArray(rows) ? rows : [];
  const ms = arr
    .filter((r) => Number(r?.external_game_source ?? r?.category) === 11)
    .map((r) => ({
      title: String(r?.name ?? ""),
      id: String(r?.uid ?? "").trim().toUpperCase(),
    }))
    .filter((r) => BIG_ID.test(r.id) && !r.id.startsWith("XBOX"));
  if (!ms.length) return null;
  const ids = new Set(ms.map((r) => r.id));
  if (ids.size === 1) return ms[0].id;
  const named = ms.filter((r) => r.title);
  const pick = pickDoc(named, title, (r) => r.title);
  return pick ? pick.id : null;
}

// deno-lint-ignore no-explicit-any
function bigIdOf(suggest: any): string | null {
  // Preferred: an explicit meta entry.
  const metas = Array.isArray(suggest?.Metas) ? suggest.Metas : [];
  for (const m of metas) {
    const k = String(m?.Key ?? "").toLowerCase();
    if ((k === "bigcatalogid" || k === "bigid" || k === "productid") && BIG_ID.test(String(m?.Value ?? ""))) {
      return String(m.Value).toUpperCase();
    }
  }
  // Fallback: last path segment of the suggestion's store URL.
  const url = String(suggest?.Url ?? "");
  const seg = url.split(/[/?#]/).filter(Boolean).pop() ?? "";
  return BIG_ID.test(seg) ? seg.toUpperCase() : null;
}

// Pick the ProductId for OUR title from an autosuggest response, with
// the shared word-boundary matching. Returns null unless the match is
// confident AND carries an extractable ProductId.
// deno-lint-ignore no-explicit-any
export function pickXboxProductId(suggestJson: any, title: string): string | null {
  // deno-lint-ignore no-explicit-any
  const candidates: { title: string; id: string }[] = [];
  // MEASURED live shape (2026-12-23, GTA VI probe): Results[].Products[]
  // with direct ProductId / Type / Title. Type "Game" only — "Durable"
  // is DLC/upgrade content and must never price the base game.
  const results = Array.isArray(suggestJson?.Results) ? suggestJson.Results : [];
  for (const r of results) {
    const prods = Array.isArray(r?.Products) ? r.Products : [];
    for (const p of prods) {
      const type = p?.Type == null ? null : String(p.Type).toLowerCase();
      if (type !== null && type !== "game") continue;
      const t = String(p?.Title ?? "");
      const id = String(p?.ProductId ?? "").trim().toUpperCase();
      if (t && BIG_ID.test(id)) candidates.push({ title: t, id });
    }
  }
  // Community-documented ResultSets/Suggests shape kept as a fallback.
  const sets = Array.isArray(suggestJson?.ResultSets) ? suggestJson.ResultSets : [];
  for (const rs of sets) {
    const suggests = Array.isArray(rs?.Suggests) ? rs.Suggests : [];
    for (const s of suggests) {
      // When a Source tag is present, only product suggestions count.
      const src = s?.Source == null ? null : String(s.Source).toLowerCase();
      if (src !== null && src !== "game" && src !== "product" && src !== "title") continue;
      const t = String(s?.Title ?? "");
      const id = bigIdOf(s);
      if (t && id) candidates.push({ title: t, id });
    }
  }
  const pick = pickDoc(candidates, title, (c) => c.title);
  return pick ? pick.id : null;
}

export type XboxPrice = { amount: number; currency: string };

// Extract the store's own current purchase price for one market from a
// /products?bigIds= response. Null whenever the store doesn't state a
// usable price for this market.
// deno-lint-ignore no-explicit-any
export function pickXboxPrice(productsJson: any): XboxPrice | null {
  const product = Array.isArray(productsJson?.Products) ? productsJson.Products[0] : null;
  const skus = Array.isArray(product?.DisplaySkuAvailabilities) ? product.DisplaySkuAvailabilities : [];
  const paid: XboxPrice[] = [];
  const free: XboxPrice[] = [];
  for (const dsa of skus) {
    if (dsa?.Sku?.Properties?.IsTrial === true) continue; // trials are not the game's price
    const avails = Array.isArray(dsa?.Availabilities) ? dsa.Availabilities : [];
    for (const av of avails) {
      // When the availability lists its Actions, it must be purchasable;
      // an availability without Actions is accepted (older shape).
      const actions = Array.isArray(av?.Actions) ? av.Actions.map((a: unknown) => String(a).toLowerCase()) : null;
      if (actions && !actions.includes("purchase")) continue;
      const price = av?.OrderManagementData?.Price; // OrderManagementData may be null
      if (!price) continue;
      const amount = Number(price.ListPrice);
      const msrp = Number(price.MSRP);
      const currency = typeof price.CurrencyCode === "string" ? price.CurrencyCode.trim().toUpperCase() : "";
      if (!Number.isFinite(amount) || amount < 0 || !/^[A-Z]{3}$/.test(currency)) continue;
      if (amount > 0) paid.push({ amount, currency });
      // Free only when the store itself prices the product at 0 MSRP —
      // a 0 ListPrice under a non-zero MSRP is a subscription/promo
      // artifact, never "this game is free".
      else if (Number.isFinite(msrp) && msrp === 0) free.push({ amount: 0, currency });
    }
  }
  if (paid.length) {
    // The store's current price; with several purchasable SKUs
    // (standard/deluxe), the cheapest purchasable edition is the
    // game's price — same rule the Steam/CheapShark passes use.
    return paid.reduce((a, b) => (b.amount < a.amount ? b : a));
  }
  return free.length ? free[0] : null;
}
