// Integration test: runs the REAL refresh-deals index.ts (unmodified)
// under Node and proves adult titles are filtered at this ingestion
// point — the door "Taboo University Book Two" originally came through.
// Run from the repo root with no installs:
//   node --experimental-strip-types supabase/functions/refresh-deals/integration/integration_test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";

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

function csDeal(over) {
  return { dealID: "D-" + over.title, gameID: over.gameID, steamAppID: "0", storeID: "1", title: over.title, salePrice: "4.99", normalPrice: "9.99", savings: "50", thumb: "t.jpg", ...over };
}

async function run(name, { dbGames, deals, expect }) {
  globalThis.__IT = {
    db: {
      config: [],
      stores: [{ id: "s1", cheapshark_store_id: 1 }],
      games: dbGames,
    },
    ops: [],
    routes: [
      [`${CS}/stores`, []],
      [`${CS}/deals?pageSize=60&pageNumber=0`, deals],
      [`${CS}/deals?pageSize=60&pageNumber=1`, []],
    ],
    fetched: [],
  };
  const res = await handler(new Request("http://test.invalid/", { method: "POST" }));
  assert.equal(res.status, 200);
  const S = globalThis.__IT;
  const gameUpserts = S.ops
    .filter((o) => o.table === "games" && o.op === "upsert")
    .flatMap((o) => Array.isArray(o.payload) ? o.payload : [o.payload]);
  const dealUpserts = S.ops
    .filter((o) => o.table === "deals" && o.op === "upsert")
    .flatMap((o) => Array.isArray(o.payload) ? o.payload : [o.payload]);
  expect({ gameUpserts, dealUpserts });
  console.log(`ok - ${name}`);
}

// Scenario 1 — THE DOOR: an unknown adult-titled deal must create
// neither a games row nor a deal row; the clean title gets both.
await run("adult title from the deals feed creates no game and no deal; clean one does", {
  dbGames: [],
  deals: [
    csDeal({ title: "Taboo University Book Two", gameID: "901" }),
    csDeal({ title: "Nice Clean Platformer", gameID: "902" }),
  ],
  expect: ({ gameUpserts, dealUpserts }) => {
    const titles = gameUpserts.map((g) => g?.title);
    assert.ok(!titles.includes("Taboo University Book Two"), "adult game row must not be created");
    assert.ok(titles.includes("Nice Clean Platformer"), "clean game row must be created");
    assert.equal(dealUpserts.length, 1, "exactly one deal row (the clean one)");
    assert.ok(String(dealUpserts[0].cheapshark_deal_id).includes("Nice Clean Platformer"));
  },
});

// Scenario 2 — an adult game ALREADY in public.games (pre-purge) stops
// receiving fresh deal rows, so the Deals feed stays clean even before
// the founder-gated purge tap.
await run("already-ingested adult game gets no fresh deal rows", {
  dbGames: [{ id: "g-taboo", title: "Taboo University Book Two", steam_app_id: null, cheapshark_game_id: 901 }],
  deals: [csDeal({ title: "Taboo University Book Two", gameID: "901" })],
  expect: ({ gameUpserts, dealUpserts }) => {
    assert.equal(gameUpserts.filter((g) => g?.title).length, 0, "no new game rows");
    assert.equal(dealUpserts.length, 0, "no deal rows for the blocked title");
  },
});

// Scenario 3 — word-boundary sanity straight through the ingester:
// Sussex is not sex.
await run("'Tales of Sussex' ingests normally (word boundaries hold)", {
  dbGames: [],
  deals: [csDeal({ title: "Tales of Sussex", gameID: "903" })],
  expect: ({ gameUpserts, dealUpserts }) => {
    assert.ok(gameUpserts.some((g) => g?.title === "Tales of Sussex"));
    assert.equal(dealUpserts.length, 1);
  },
});

console.log("\n3 refresh-deals scenarios passed");
