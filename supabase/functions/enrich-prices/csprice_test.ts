// Regression tests for strict CheapShark price parsing — the
// "paid game shown as FREE" bug class (founder rule: free only when
// the store itself says free; CheapShark data can never assert free).
// Run with no installs:
//   node --experimental-strip-types supabase/functions/enrich-prices/csprice_test.ts
import assert from "node:assert/strict";
import { csCheapest, csPrice } from "./csprice.ts";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// ---------- csPrice ----------
test("plain CheapShark price strings parse", () => {
  assert.equal(csPrice("9.99"), 9.99);
  assert.equal(csPrice("14"), 14);
  assert.equal(csPrice(" 12.50 "), 12.5);
  assert.equal(csPrice(7.49), 7.49);
});

test("REGRESSION: empty/null price must not become $0 FREE (Number('') is 0)", () => {
  assert.equal(csPrice(""), null);
  assert.equal(csPrice("   "), null);
  assert.equal(csPrice(null), null);
  assert.equal(csPrice(undefined), null);
});

test("REGRESSION: a CheapShark '0.00' may never assert FREE — only Steam is_free may", () => {
  assert.equal(csPrice("0.00"), null);
  assert.equal(csPrice("0"), null);
  assert.equal(csPrice(0), null);
});

test("REGRESSION: junk strings must not NaN-poison the resolver ladder", () => {
  // price = Number('n/a') = NaN is '!= null', which used to skip every
  // later fallback (CheapShark title search, Steam appdetails, search).
  assert.equal(csPrice("n/a"), null);
  assert.equal(csPrice("free"), null);
  assert.equal(csPrice("1,99"), null);
  assert.equal(csPrice("$9.99"), null);
  assert.equal(csPrice("-1"), null);
  assert.equal(csPrice("1e3"), null);
  assert.equal(csPrice({}), null);
  assert.equal(csPrice([]), null);
  assert.equal(csPrice(true), null);
  assert.equal(csPrice(Number.NaN), null);
  assert.equal(csPrice(Infinity), null);
});

// ---------- csCheapest ----------
test("cheapest live deal wins", () => {
  assert.equal(csCheapest([{ price: "14.99" }, { price: "9.99" }, { price: "19.99" }]), 9.99);
});

test("REGRESSION: deals with missing prices used to produce $0 via Math.min", () => {
  // Old code: Number(null) = 0 passed the >= 0 filter and won Math.min.
  assert.equal(csCheapest([{ price: null }, { price: "" }]), null);
  assert.equal(csCheapest([{}, { price: undefined }]), null);
});

test("REGRESSION: a '0.00' promo row is ignored, the real deal price wins", () => {
  // Old code: best_price became 0 -> the feed said FREE on a paid game.
  assert.equal(csCheapest([{ price: "0.00" }, { price: "19.99" }]), 19.99);
  assert.equal(csCheapest([{ price: "0.00" }]), null);
});

test("empty or malformed deals arrays are null, never throw", () => {
  assert.equal(csCheapest([]), null);
  assert.equal(csCheapest(null), null);
  assert.equal(csCheapest(undefined), null);
  assert.equal(csCheapest("deals"), null);
  assert.equal(csCheapest([null, "x", 42]), null);
});

console.log(`\n${passed} tests passed`);
