// Integration test: runs the REAL open-deal index.ts (unmodified)
// under Node — the tap-a-deal flow. Asserts the 302 destinations for
// every rung of the fallback ladder, plus missing-id handling and the
// stringly-typed JSON CheapShark actually serves.
// Run from the repo root with no installs:
//   node --experimental-strip-types supabase/functions/open-deal/integration/integration_test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

// Reuse the enrich-prices test loader + supabase stub.
register("../../enrich-prices/integration/loader.mjs", import.meta.url);

let handler = null;
globalThis.Deno = {
  env: { get: () => "http://test.invalid" },
  serve: (h) => { handler = h; },
};
globalThis.fetch = async (url) => {
  const u = String(url);
  const S = globalThis.__IT;
  S.fetched.push(u);
  for (const [prefix, body] of S.routes) {
    if (u.startsWith(prefix)) {
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  }
  return new Response("nope", { status: 404 });
};

await import("../index.ts");
assert.ok(handler, "Deno.serve handler captured");

const CS = "https://www.cheapshark.com/api/1.0";
const DEAL_ID = "11111111-2222-3333-4444-555555555555";

function dealRow(over = {}) {
  return {
    id: DEAL_ID,
    cheapshark_deal_id: "STOREDDEAL123",
    game_id: "g1",
    store_id: 7,
    stores: { cheapshark_store_id: "7" }, // PostgREST serves joined scalars as stored; CS ids are stringly
    games: { title: "Some Game", cheapshark_game_id: 42, steam_app_id: 900 },
    ...over,
  };
}

async function run(name, { deal, routes, id, expectStatus, expectLocation }) {
  globalThis.__IT = { db: { deals: deal ? [deal] : [] }, ops: [], routes: routes ?? [], fetched: [] };
  const res = await handler(new Request(`http://test.invalid/open-deal?id=${id ?? DEAL_ID}`));
  assert.equal(res.status, expectStatus, `${name}: status ${res.status} != ${expectStatus}`);
  if (expectLocation !== undefined) {
    assert.equal(res.headers.get("Location"), expectLocation, `${name}: wrong destination`);
  }
  console.log(`ok - ${name}`);
}

const redirect = (dealID) => `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(dealID)}`;

// ---- missing / malformed ids ----
await run("malformed id is a 400, no lookups", { id: "../../etc", expectStatus: 400 });
await run("unknown deal id is a 404", { deal: null, expectStatus: 404 });

// ---- live resolution ladder ----
await run("same-store live deal wins (stringly storeID/price handled)", {
  deal: dealRow(),
  routes: [[`${CS}/games?id=42`, { deals: [
    { dealID: "CHEAPEST_ELSEWHERE", storeID: "1", price: "3.99" },
    { dealID: "SAMESTORE_DEAL", storeID: "7", price: "4.99" },
  ] }]],
  expectStatus: 302,
  expectLocation: redirect("SAMESTORE_DEAL"),
});

await run("same store gone: cheapest live deal anywhere", {
  deal: dealRow(),
  routes: [[`${CS}/games?id=42`, { deals: [
    { dealID: "EXPENSIVE", storeID: "1", price: "9.99" },
    { dealID: "CHEAPEST", storeID: "2", price: "2.49" },
  ] }]],
  expectStatus: 302,
  expectLocation: redirect("CHEAPEST"),
});

// REGRESSION: CheapShark rows with a missing/empty price parse as $0
// via Number('') and used to WIN the cheapest sort — routing the user
// to a phantom "free" deal instead of the real cheapest one.
await run("a missing-price row never outranks a real deal", {
  deal: dealRow(),
  routes: [[`${CS}/games?id=42`, { deals: [
    { dealID: "PHANTOM", storeID: "1", price: "" },
    { dealID: "REAL", storeID: "2", price: "4.99" },
  ] }]],
  expectStatus: 302,
  expectLocation: redirect("REAL"),
});

await run("only junk-priced live rows: stored deal id fallback, not a phantom", {
  deal: dealRow(),
  routes: [[`${CS}/games?id=42`, { deals: [
    { dealID: "PHANTOM", storeID: "1", price: "" },
    { dealID: "NANROW", storeID: "2", price: "n/a" },
  ] }]],
  expectStatus: 302,
  expectLocation: redirect("STOREDDEAL123"),
});

// ---- fallbacks when CheapShark is unreachable / knows nothing ----
await run("CheapShark down: stored deal id still redirects", {
  deal: dealRow(),
  routes: [], // games?id= 404s
  expectStatus: 302,
  expectLocation: redirect("STOREDDEAL123"),
});

await run("no live deals and no stored id: Steam page fallback", {
  deal: dealRow({ cheapshark_deal_id: null }),
  routes: [[`${CS}/games?id=42`, { deals: [] }]],
  expectStatus: 302,
  expectLocation: "https://store.steampowered.com/app/900",
});

await run("nothing anywhere: honest 404, never a made-up destination", {
  deal: dealRow({ cheapshark_deal_id: null, games: { title: "G", cheapshark_game_id: null, steam_app_id: null } }),
  expectStatus: 404,
});

// joined store row missing entirely: must not crash, cheapest-any wins
await run("missing stores join: cheapest live deal anywhere", {
  deal: dealRow({ stores: null }),
  routes: [[`${CS}/games?id=42`, { deals: [{ dealID: "ONLY", storeID: "3", price: "6.00" }] }]],
  expectStatus: 302,
  expectLocation: redirect("ONLY"),
});

console.log("\n9 open-deal scenarios passed");
