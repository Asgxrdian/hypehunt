// Integration test: runs the REAL enrich-prices index.ts (unmodified)
// under Node, exercising all three CheapShark call paths PLUS the v12
// batch-prefetch path through the actual resolver ladder, with the
// Steam is_free and confirmedNotFree behaviors asserted.
// Run from the repo root with no installs:
//   node --experimental-strip-types supabase/functions/enrich-prices/integration/integration_test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

register("./loader.mjs", import.meta.url);

// ---- Deno shim: captures the handler, serves env vars ----
let handler = null;
globalThis.Deno = {
  env: { get: () => "http://test.invalid" },
  serve: (h) => { handler = h; },
};

// ---- fetch stub: scenario route table, exact-prefix match ----
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  const S = globalThis.__IT;
  S.fetched.push(u);
  for (const [prefix, body] of S.routes) {
    if (u.startsWith(prefix)) {
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  }
  return new Response("not found", { status: 404 });
};

await import("../index.ts");
assert.ok(handler, "Deno.serve handler captured");
globalThis.fetch = globalThis.fetch; // keep stub; realFetch unused on purpose
void realFetch;

const CS = "https://www.cheapshark.com/api/1.0";
const STEAM = "https://store.steampowered.com/api";

function appdetails(appId, data) {
  return [`${STEAM}/appdetails?appids=${appId}`, { [String(appId)]: { success: true, data } }];
}
const PAID = (cents) => ({ is_free: false, price_overview: { currency: "USD", final: cents }, release_date: { coming_soon: false, date: "Jan 1, 2026" } });

async function run(name, { game, routes, expect }) {
  globalThis.__IT = {
    db: { games: [game], user_preferences: [] },
    ops: [],
    routes,
    fetched: [],
  };
  const res = await handler(new Request("http://test.invalid/", { method: "POST", body: "{}" }));
  assert.equal(res.status, 200);
  const S = globalThis.__IT;
  const gameUpdates = S.ops.filter((o) => o.table === "games" && o.op === "update");
  const patch = Object.assign({}, ...gameUpdates.map((o) => o.payload ?? {}));
  const upserts = S.ops.filter((o) => o.table === "game_prices" && o.op === "upsert").map((o) => o.payload);
  const deletes = S.ops.filter((o) => o.table === "game_prices" && o.op === "delete");
  expect({ patch, upserts, deletes, fetched: S.fetched });
  console.log(`ok - ${name}`);
}

const base = { best_price: null, best_price_checked_at: null, cover_url: "x.jpg", platforms: ["pc"], release_date: "2026-01-01", store_links: [], rawg_id: 1, igdb_id: null };

// S1 — THE REGRESSION: v12 batch-prefetch path (games?ids=) with
// missing deal prices must not mint $0 FREE; resolver must fall
// through to Steam's real price.
await run("prefetch path: missing deal prices never become FREE, Steam price wins", {
  game: { ...base, id: "g1", title: "Paid Game", cheapshark_game_id: 77, steam_app_id: 500 },
  routes: [
    [`${CS}/games?ids=77`, { "77": { deals: [{ price: null }, { price: "" }], info: { steamAppID: "500" } } }],
    [`${CS}/games?steamAppID=500`, []],
    [`${CS}/games?title=`, []],
    appdetails(500, PAID(1999)),
  ],
  expect: ({ patch, upserts }) => {
    assert.equal(patch.best_price, 19.99, `best_price must be 19.99, got ${patch.best_price}`);
    assert.equal(upserts.length, 1);
    assert.equal(upserts[0].amount, 19.99);
    assert.equal(upserts[0].currency, "USD");
  },
});

// S2 — a CheapShark "0.00" never asserts FREE, but Steam is_free still can.
await run("games?id= path: '0.00' rejected; Steam is_free=true keeps honest FREE", {
  game: { ...base, id: "g2", title: "Actually Free Game", cheapshark_game_id: 88, steam_app_id: 600 },
  routes: [
    [`${CS}/games?ids=88`, {}], // not in batch -> per-game fallback
    [`${CS}/games?id=88`, { deals: [{ price: "0.00" }], info: {} }],
    [`${CS}/games?steamAppID=600`, []],
    [`${CS}/games?title=`, []],
    appdetails(600, { is_free: true, release_date: { coming_soon: false, date: "Jan 1, 2026" } }),
  ],
  expect: ({ patch, upserts }) => {
    assert.equal(patch.best_price, 0, "Steam is_free=true must still produce FREE");
    assert.equal(upserts[0].amount, 0);
  },
});

// S3 — junk cheapest ("n/a") must not NaN-poison the ladder.
await run("steamAppID path: junk cheapest falls through to Steam price (no NaN poisoning)", {
  game: { ...base, id: "g3", title: "Nanny Game", cheapshark_game_id: null, steam_app_id: 700 },
  routes: [
    [`${CS}/games?steamAppID=700`, [{ cheapest: "n/a" }]],
    [`${CS}/games?title=`, []],
    appdetails(700, PAID(999)),
  ],
  expect: ({ patch, upserts }) => {
    assert.equal(patch.best_price, 9.99, `NaN poisoning: expected 9.99, got ${patch.best_price}`);
    assert.equal(upserts[0].amount, 9.99);
  },
});

// S4 — title path: empty cheapest yields no price but the Steam id is
// learned and the Steam-direct price lands in the same run.
await run("title path: Steam id learned despite empty cheapest; Steam price used", {
  game: { ...base, id: "g4", title: "Indie Gem", cheapshark_game_id: null, steam_app_id: null },
  routes: [
    [`${CS}/games?title=Indie%20Gem`, [{ external: "Indie Gem", cheapest: "", steamAppID: "12345" }]],
    appdetails(12345, PAID(1499)),
  ],
  expect: ({ patch, upserts }) => {
    assert.equal(patch.steam_app_id, 12345, "matched record's Steam id must be backfilled");
    assert.equal(patch.best_price, 14.99);
    assert.equal(upserts[0].amount, 14.99);
  },
});

// S5 — a valid paid CheapShark price is used as-is, cheapest deal wins,
// and no Steam request is needed.
await run("prefetch path: valid paid prices work, cheapest wins, Steam untouched", {
  game: { ...base, id: "g5", title: "Deal Game", cheapshark_game_id: 99, steam_app_id: null },
  routes: [
    [`${CS}/games?ids=99`, { "99": { deals: [{ price: "12.99" }, { price: "7.49" }], info: {} } }],
  ],
  expect: ({ patch, upserts, fetched }) => {
    assert.equal(patch.best_price, 7.49);
    assert.equal(upserts[0].amount, 7.49);
    assert.ok(!fetched.some((u) => u.includes("steampowered")), "no Steam call when CheapShark priced it");
  },
});

// S6 — confirmedNotFree: Steam says paid-but-unpriced; a stale $0 is
// cleared from best_price and the $0 game_prices row is deleted.
await run("fallback: confirmedNotFree clears a stale FREE", {
  game: { ...base, id: "g6", title: "Stale Free Game", cheapshark_game_id: null, steam_app_id: 800, best_price: 0 },
  routes: [
    [`${CS}/games?steamAppID=800`, []],
    [`${CS}/games?title=`, []],
    appdetails(800, { is_free: false, release_date: { coming_soon: false, date: "Jan 1, 2026" } }),
  ],
  expect: ({ patch, upserts, deletes }) => {
    assert.equal(patch.best_price, null, "stale $0 must be cleared to null");
    assert.equal(upserts.length, 0, "no price row may be written");
    assert.equal(deletes.length, 1, "the $0 US game_prices row must be deleted");
  },
});

// S7 — v9 gate in the storesearch path: a final of 0 with is_free=false
// never becomes FREE; is_free=true still does.
await run("storesearch final=0 goes through the is_free gate", {
  game: { ...base, id: "g7", title: "Zero Final Game", cheapshark_game_id: null, steam_app_id: null },
  routes: [
    [`${CS}/games?title=Zero%20Final%20Game`, []],
    [`${STEAM}/storesearch/?term=Zero%20Final%20Game`, { items: [{ id: 950, name: "Zero Final Game", price: { currency: "USD", final: 0 } }] }],
    appdetails(950, { is_free: false, release_date: { coming_soon: false, date: "Jan 1, 2026" } }),
  ],
  expect: ({ patch, upserts }) => {
    assert.ok(patch.best_price === undefined || patch.best_price === null,
      `no $0 without is_free: got ${patch.best_price}`);
    assert.equal(upserts.length, 0, "no $0 price row may be written");
  },
});

await run("storesearch final=0 with is_free=true is honest FREE", {
  game: { ...base, id: "g8", title: "Free Final Game", cheapshark_game_id: null, steam_app_id: null },
  routes: [
    [`${CS}/games?title=Free%20Final%20Game`, []],
    [`${STEAM}/storesearch/?term=Free%20Final%20Game`, { items: [{ id: 951, name: "Free Final Game", price: { currency: "USD", final: 0 } }] }],
    appdetails(951, { is_free: true, release_date: { coming_soon: false, date: "Jan 1, 2026" } }),
  ],
  expect: ({ patch, upserts }) => {
    assert.equal(patch.best_price, 0);
    assert.equal(upserts[0]?.amount, 0);
  },
});

console.log("\n8 integration scenarios passed");
