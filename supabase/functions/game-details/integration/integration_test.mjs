// Integration test: runs the REAL game-details index.ts (unmodified)
// under Node — the game-page flow. Pins three founder rules:
//   - CheapShark data never mints FREE or NaN-poisons (Bible/patch-3 rule),
//   - "no price on Steam is TBA, never $0 — free only when is_free" (v9),
//   - cover_url '' means DELIBERATELY HIDDEN and is respected
//     (cover_hide_semantics migration).
// Run from the repo root with no installs:
//   node --experimental-strip-types supabase/functions/game-details/integration/integration_test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

register("../../enrich-prices/integration/loader.mjs", import.meta.url);

let handler = null;
globalThis.Deno = {
  env: { get: (k) => (k === "RAWG_API_KEY" ? "" : "http://test.invalid") }, // no RAWG key: enrich block stays off
  serve: (h) => { handler = h; },
};
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const S = globalThis.__IT;
  S.fetched.push(u);
  for (const [prefix, body] of S.routes) {
    if (u.startsWith(prefix)) {
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  }
  void init;
  return new Response("nope", { status: 404 });
};

await import("../index.ts");
assert.ok(handler, "Deno.serve handler captured");

const CS = "https://www.cheapshark.com/api/1.0";
const SEARCH = "https://store.steampowered.com/api/storesearch/";
const DETAILS = "https://store.steampowered.com/api/appdetails";

const FRESH = new Date().toISOString();

function baseGame(over = {}) {
  return {
    id: "g1", title: "Paid Thing", slug: "paid-thing",
    cover_url: "https://img/x.jpg", steam_app_id: 77, rawg_id: null, igdb_id: 9,
    best_price: null, best_price_checked_at: null,
    platforms: ["pc"], store_links: [{ store_id: 1, url: "https://store.steampowered.com/app/77" }],
    flags: [], details_refreshed_at: FRESH,
    ...over,
  };
}

async function run(name, { game, routes, expect }) {
  globalThis.__IT = {
    db: { games: [game], user_preferences: [], game_prices: [], config: [], deals: [] },
    ops: [],
    routes: routes ?? [],
    fetched: [],
  };
  const res = await handler(new Request("http://test.invalid/", { method: "POST", body: JSON.stringify({ game_id: game.id }) }));
  assert.equal(res.status, 200, `${name}: HTTP ${res.status}`);
  const bodyText = await res.text();
  const body = JSON.parse(bodyText);
  const S = globalThis.__IT;
  const gameUpdates = S.ops.filter((o) => o.table === "games" && o.op === "update");
  const patch = Object.assign({}, ...gameUpdates.map((o) => o.payload ?? {}));
  const priceUpserts = S.ops.filter((o) => o.table === "game_prices" && o.op === "upsert").map((o) => o.payload);
  expect({ patch, priceUpserts, body });
  console.log(`ok - ${name}`);
}

// S1 — REGRESSION (cover_hide_semantics): a deliberately hidden cover
// ('') must never be overwritten with a constructed legacy Steam URL.
await run("deliberate '' cover hide is respected, never resurrected", {
  game: baseGame({ cover_url: "", best_price: 5, best_price_checked_at: FRESH }),
  routes: [],
  expect: ({ patch }) => {
    assert.ok(!("cover_url" in patch), `cover_url must not be written, got ${JSON.stringify(patch.cover_url)}`);
  },
});

// S1b — a NULL cover (accidental wipe) still gets the visible-beats-
// hidden Steam fallback, same as the DB trigger.
await run("null cover still gets the Steam fallback (visible beats hidden)", {
  game: baseGame({ cover_url: null, best_price: 5, best_price_checked_at: FRESH }),
  routes: [],
  expect: ({ patch }) => {
    assert.ok(String(patch.cover_url ?? "").includes("/steam/apps/77/"), "fallback cover expected");
  },
});

// S2 — REGRESSION (patch-3 rule, this function was missed): a
// CheapShark cheapest of "" must not become $0 FREE; Steam's real
// price must win.
await run("CheapShark cheapest '' never becomes FREE; Steam price wins", {
  game: baseGame(),
  routes: [
    [`${CS}/games?steamAppID=77`, [{ cheapest: "", steamAppID: "77" }]],
    [`${SEARCH}?term=Paid%20Thing`, { items: [{ id: 77, name: "Paid Thing", price: { currency: "USD", final: 1999 } }] }],
  ],
  expect: ({ patch, priceUpserts }) => {
    assert.equal(patch.best_price, 19.99, `best_price must be 19.99, got ${patch.best_price}`);
    assert.equal(priceUpserts[0]?.amount, 19.99);
  },
});

// S2b — junk cheapest must not NaN-poison the Steam fallback.
await run("CheapShark cheapest 'n/a' falls through to Steam price", {
  game: baseGame(),
  routes: [
    [`${CS}/games?steamAppID=77`, [{ cheapest: "n/a", steamAppID: "77" }]],
    [`${SEARCH}?term=Paid%20Thing`, { items: [{ id: 77, name: "Paid Thing", price: { currency: "USD", final: 1499 } }] }],
  ],
  expect: ({ patch }) => {
    assert.equal(patch.best_price, 14.99, `NaN poisoning: expected 14.99, got ${patch.best_price}`);
  },
});

// S3 — REGRESSION (v9 rule): a storesearch price.final of 0 is not a
// price; only Steam's is_free may say FREE. is_free=false => no $0.
await run("storesearch final=0 with is_free=false never becomes FREE", {
  game: baseGame({ steam_app_id: 900, store_links: [{ store_id: 1, url: "https://store.steampowered.com/app/900" }] }),
  routes: [
    [`${CS}/games?steamAppID=900`, []],
    [`${CS}/games?title=`, []],
    [`${SEARCH}?term=Paid%20Thing`, { items: [{ id: 900, name: "Paid Thing", price: { currency: "USD", final: 0 } }] }],
    [`${DETAILS}?appids=900`, { "900": { success: true, data: { is_free: false } } }],
  ],
  expect: ({ patch, priceUpserts }) => {
    assert.ok(patch.best_price === undefined || patch.best_price === null,
      `no $0 without is_free: got best_price ${patch.best_price}`);
    assert.equal(priceUpserts.length, 0, "no $0 price row may be written");
  },
});

// S3b — the honest FREE still works: no storesearch price object and
// Steam's is_free=true.
await run("genuinely free-to-play (is_free=true) still shows FREE", {
  game: baseGame({ steam_app_id: 901, store_links: [{ store_id: 1, url: "https://store.steampowered.com/app/901" }] }),
  routes: [
    [`${CS}/games?steamAppID=901`, []],
    [`${CS}/games?title=`, []],
    [`${SEARCH}?term=Paid%20Thing`, { items: [{ id: 901, name: "Paid Thing" }] }],
    [`${DETAILS}?appids=901`, { "901": { success: true, data: { is_free: true } } }],
  ],
  expect: ({ patch, priceUpserts }) => {
    assert.equal(patch.best_price, 0, "is_free=true must yield FREE");
    assert.equal(priceUpserts[0]?.amount, 0);
  },
});

console.log("\n6 game-details scenarios passed");
