// Tests for the pure Xbox DisplayCatalog logic (xbox.ts / match.ts).
// Runs under plain Node (no installs):
//   node --experimental-strip-types supabase/functions/enrich-console-prices/xbox_test.ts
// and equally under `deno test --no-check` if preferred.
// Fixtures follow Microsoft's published Store product schema
// (Products[].DisplaySkuAvailabilities[].Availabilities[]
//   .OrderManagementData.Price { ListPrice, CurrencyCode, MSRP }).
import assert from "node:assert/strict";
import { pickIgdbMsStoreId, pickXboxPrice, pickXboxProductId, xboxProductsUrl, xboxSuggestUrl } from "./xbox.ts";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// ---------- helpers to build schema-shaped fixtures ----------
type Av = {
  Actions?: string[];
  OrderManagementData?: { Price: { ListPrice: number; CurrencyCode: string; MSRP: number } } | null;
};
function sku(avails: Av[], isTrial?: boolean) {
  return { Sku: { Properties: { IsTrial: isTrial ?? null } }, Availabilities: avails };
}
function product(skus: unknown[]) {
  return { Products: [{ ProductId: "9NTEST000001", DisplaySkuAvailabilities: skus }] };
}
const price = (list: number, msrp: number, cur = "USD"): Av => ({
  Actions: ["Details", "Purchase"],
  OrderManagementData: { Price: { ListPrice: list, CurrencyCode: cur, MSRP: msrp } },
});

// ---------- pickXboxPrice ----------
test("plain paid price is returned as the store states it", () => {
  assert.deepEqual(
    pickXboxPrice(product([sku([price(69.99, 69.99)])])),
    { amount: 69.99, currency: "USD" },
  );
});

test("a discount: current ListPrice wins (MSRP is not the price)", () => {
  assert.deepEqual(
    pickXboxPrice(product([sku([price(48.99, 69.99)])])),
    { amount: 48.99, currency: "USD" },
  );
});

test("several purchasable editions: cheapest edition is the game's price", () => {
  assert.deepEqual(
    pickXboxPrice(product([sku([price(89.99, 89.99)]), sku([price(59.99, 59.99)])])),
    { amount: 59.99, currency: "USD" },
  );
});

test("trial SKUs are never the game's price", () => {
  assert.deepEqual(
    pickXboxPrice(product([sku([price(0, 0)], true), sku([price(39.99, 39.99)])])),
    { amount: 39.99, currency: "USD" },
  );
});

test("free only when the store says free: 0 under a real MSRP is rejected", () => {
  // Game Pass / promo artifact: ListPrice 0 but the product costs 69.99.
  assert.equal(pickXboxPrice(product([sku([price(0, 69.99)])])), null);
});

test("genuinely free product (0 list, 0 MSRP) is honored", () => {
  assert.deepEqual(
    pickXboxPrice(product([sku([price(0, 0)])])),
    { amount: 0, currency: "USD" },
  );
});

test("a paid price beats a free artifact when both exist", () => {
  assert.deepEqual(
    pickXboxPrice(product([sku([price(0, 0)]), sku([price(29.99, 29.99)])])),
    { amount: 29.99, currency: "USD" },
  );
});

test("availabilities without a Purchase action are not prices", () => {
  const av: Av = { Actions: ["Details"], OrderManagementData: { Price: { ListPrice: 9.99, CurrencyCode: "USD", MSRP: 9.99 } } };
  assert.equal(pickXboxPrice(product([sku([av])])), null);
});

test("availability without an Actions list is accepted (older shape)", () => {
  const av: Av = { OrderManagementData: { Price: { ListPrice: 19.99, CurrencyCode: "EUR", MSRP: 19.99 } } };
  assert.deepEqual(pickXboxPrice(product([sku([av])])), { amount: 19.99, currency: "EUR" });
});

test("null OrderManagementData (schema allows it) is skipped safely", () => {
  assert.equal(pickXboxPrice(product([sku([{ Actions: ["Purchase"], OrderManagementData: null }])])), null);
});

test("regional currency passes through untouched", () => {
  assert.deepEqual(
    pickXboxPrice(product([sku([price(349, 349, "PLN")])])),
    { amount: 349, currency: "PLN" },
  );
});

test("bad currency / NaN / negative amounts are never written", () => {
  assert.equal(pickXboxPrice(product([sku([price(Number.NaN, 1)])])), null);
  assert.equal(pickXboxPrice(product([sku([price(-5, 5)])])), null);
  assert.equal(pickXboxPrice(product([sku([price(10, 10, "usd$")])])), null);
});

test("malformed or empty responses return null, never throw", () => {
  for (const junk of [null, undefined, {}, { Products: [] }, { Products: [{}] }, "nope", 42, { Products: [{ DisplaySkuAvailabilities: [{}] }] }]) {
    assert.equal(pickXboxPrice(junk), null);
  }
});

// ---------- pickXboxProductId ----------
// The REAL measured shape (live probe 2026-12-23: GTA VI, verbatim
// structure): Results[].Products[] with direct ProductId/Type/Title.
test("MEASURED shape: GTA VI exact match wins over Ultimate Edition; Durable DLC ignored", () => {
  const real = {
    Results: [
      { ProductFamilyName: "Games", Products: [{ ProductId: "9NP019G7NZXT", Type: "Game", Title: "Grand Theft Auto VI" }] },
      { ProductFamilyName: "Games", Products: [{ ProductId: "9PN8DW2WTFF8", Type: "Game", Title: "Grand Theft Auto VI: Ultimate Edition" }] },
      { ProductFamilyName: "Games", Products: [{ ProductId: "9PN4LLBR8RCH", Type: "Durable", Title: "Grand Theft Auto VI: Ultimate Edition Upgrade" }] },
    ],
  };
  assert.equal(pickXboxProductId(real, "Grand Theft Auto VI"), "9NP019G7NZXT");
  // ...and Vice City still can't match VI even in this shape.
  assert.equal(pickXboxProductId({
    Results: [{ Products: [{ ProductId: "9WRONGID0001", Type: "Game", Title: "Grand Theft Auto: Vice City" }] }],
  }, "Grand Theft Auto VI"), null);
});

function suggests(items: unknown[]) {
  return { ResultSets: [{ Suggests: items }] };
}

test("ProductId from Metas (BigCatalogId)", () => {
  const s = suggests([{ Source: "Game", Title: "Nightwire", Metas: [{ Key: "BigCatalogId", Value: "9nblggh4r315" }] }]);
  assert.equal(pickXboxProductId(s, "Nightwire"), "9NBLGGH4R315");
});

test("ProductId falls back to the suggestion URL's last segment", () => {
  const s = suggests([{ Source: "Game", Title: "Nightwire", Url: "/en-us/p/nightwire/9NBLGGH4R315" }]);
  assert.equal(pickXboxProductId(s, "Nightwire"), "9NBLGGH4R315");
});

test("word-boundary rule: GTA VI must never match Vice City", () => {
  const s = suggests([
    { Source: "Game", Title: "Grand Theft Auto: Vice City", Url: "/en-us/p/x/9WRONGID0001" },
  ]);
  assert.equal(pickXboxProductId(s, "Grand Theft Auto VI"), null);
});

test("exact match beats a superset; unique superset is accepted", () => {
  const both = suggests([
    { Source: "Game", Title: "Hollow Knight: Silksong", Url: "/p/a/9EXACTID0001" },
    { Source: "Game", Title: "Hollow Knight: Silksong Deluxe", Url: "/p/b/9SUPERID0001" },
  ]);
  assert.equal(pickXboxProductId(both, "Hollow Knight: Silksong"), "9EXACTID0001");
  const supOnly = suggests([{ Source: "Game", Title: "Celeste 64 Ultimate", Url: "/p/b/9SUPERID0001" }]);
  assert.equal(pickXboxProductId(supOnly, "Celeste 64"), "9SUPERID0001");
});

test("two plausible supersets = ambiguous = no match (honest TBA)", () => {
  const s = suggests([
    { Source: "Game", Title: "Metro Prime Remastered", Url: "/p/a/9AAAAAAAAAA1" },
    { Source: "Game", Title: "Metro Prime Collection", Url: "/p/b/9BBBBBBBBBB1" },
  ]);
  assert.equal(pickXboxProductId(s, "Metro Prime"), null);
});

test("non-product suggestion sources are ignored", () => {
  const s = suggests([{ Source: "SearchTerm", Title: "nightwire", Url: "/search?q=nightwire" }]);
  assert.equal(pickXboxProductId(s, "Nightwire"), null);
});

test("malformed suggest responses return null, never throw", () => {
  for (const junk of [null, {}, { ResultSets: null }, { ResultSets: [{}] }, { ResultSets: [{ Suggests: [{}] }] }]) {
    assert.equal(pickXboxProductId(junk, "Anything"), null);
  }
});

// ---------- pickIgdbMsStoreId (IGDB external_games -> ProductId) ----------
test("single Microsoft row: uid is the ProductId", () => {
  const rows = [
    { external_game_source: 1, name: "Nightwire", uid: "5039650" }, // Steam row ignored
    { external_game_source: 11, name: "Nightwire", uid: "9nblggh4r315" },
  ];
  assert.equal(pickIgdbMsStoreId(rows, "Nightwire"), "9NBLGGH4R315");
});

test("deprecated `category` spelling still counts as Microsoft", () => {
  const rows = [{ category: 11, name: "Old Row", uid: "9OLDCATID001" }];
  assert.equal(pickIgdbMsStoreId(rows, "Old Row"), "9OLDCATID001");
});

test("Xbox 360 marketplace ids are never a Store ProductId", () => {
  // ~7% of IGDB's Microsoft rows carry an old 360 id — must be skipped.
  const rows = [{ external_game_source: 11, name: "Classic", uid: "xbox360prod1" }];
  assert.equal(pickIgdbMsStoreId(rows, "Classic"), null);
  const mixed = [
    { external_game_source: 11, name: "Classic", uid: "xbox360prod1" },
    { external_game_source: 11, name: "Classic", uid: "9REALID00001" },
  ];
  assert.equal(pickIgdbMsStoreId(mixed, "Classic"), "9REALID00001");
});

test("several Microsoft rows, one product: taken as-is", () => {
  const rows = [
    { external_game_source: 11, name: "Game", uid: "9SAMEID00001" },
    { external_game_source: 11, name: "Game (Windows)", uid: "9SAMEID00001" },
  ];
  assert.equal(pickIgdbMsStoreId(rows, "Game"), "9SAMEID00001");
});

test("editions as separate products: exact title wins by word-boundary rules", () => {
  const rows = [
    { external_game_source: 11, name: "Mystic Pathways", uid: "9EXACTID0001" },
    { external_game_source: 11, name: "Mystic Pathways Deluxe Edition", uid: "9DELUXEID001" },
  ];
  assert.equal(pickIgdbMsStoreId(rows, "Mystic Pathways"), "9EXACTID0001");
});

test("several distinct products without a confident match: null (fallback's turn)", () => {
  const rows = [
    { external_game_source: 11, name: "Bundle A", uid: "9AAAAAAAAAA1" },
    { external_game_source: 11, name: "Bundle B", uid: "9BBBBBBBBBB1" },
  ];
  assert.equal(pickIgdbMsStoreId(rows, "Something Else"), null);
});

test("non-Microsoft sources and malformed IGDB rows return null, never throw", () => {
  assert.equal(pickIgdbMsStoreId([{ external_game_source: 36, uid: "PSSTOREID001" }], "X"), null);
  for (const junk of [null, undefined, {}, "x", [{}], [{ external_game_source: 11 }]]) {
    assert.equal(pickIgdbMsStoreId(junk, "X"), null);
  }
});

// ---------- URL builders ----------
test("URLs hit DisplayCatalog v7.0 with encoded query and market", () => {
  assert.equal(
    xboxSuggestUrl("Alan Wake 2", "GB"),
    "https://displaycatalog.mp.microsoft.com/v7.0/productFamilies/autosuggest?market=GB&languages=en-us&productFamilyNames=Games&query=Alan%20Wake%202",
  );
  assert.equal(
    xboxProductsUrl("9NBLGGH4R315", "DE"),
    "https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=9NBLGGH4R315&market=DE&languages=en-us",
  );
});

console.log(`\n${passed} tests passed`);
