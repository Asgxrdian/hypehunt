// Regression tests for the shared adult-title filter.
// Run with no installs:
//   node --experimental-strip-types supabase/functions/_shared/adult_test.ts
import assert from "node:assert/strict";
import { isAdultTitle } from "./adult.ts";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

test("REGRESSION: 'Taboo University Book Two' is blocked (the deals-feed leak)", () => {
  assert.equal(isAdultTitle("Taboo University Book Two"), true);
});

test("every founder-approved word blocks, as a whole word, any case", () => {
  for (const w of ["sex", "sexual", "porn", "hentai", "nsfw", "xxx", "ecchi", "erotic", "futa", "taboo"]) {
    assert.equal(isAdultTitle(`Some ${w} Game`), true, w);
    assert.equal(isAdultTitle(w.toUpperCase()), true, w);
  }
});

test("word boundaries: real places and titles containing the letters pass", () => {
  for (const t of [
    "Sussex Tales", "Essex Skies", "Middlesex Manor", // 'sex' inside a word
    "The Sexy Brutale", // 'sexy' is not on the founder list
    "Tabooley Kitchen", // 'taboo' inside a word
    "Foxxxen", // 'xxx' inside a word
    "Hollow Knight: Silksong", "Grand Theft Auto VI",
  ]) {
    assert.equal(isAdultTitle(t), false, t);
  }
});

test("blocked word at start, end, or punctuation-adjacent still blocks", () => {
  assert.equal(isAdultTitle("XXX: Reloaded"), true);
  assert.equal(isAdultTitle("College Taboo"), true);
  assert.equal(isAdultTitle("Hentai-Collection 3"), true);
});

test("null/undefined/non-strings never throw, never block", () => {
  assert.equal(isAdultTitle(null), false);
  assert.equal(isAdultTitle(undefined), false);
  assert.equal(isAdultTitle(42), false);
});

// ---------- parity with the pending migration's \m(...)\M semantics ----------
// JS \b and Postgres \m..\M agree wherever only ASCII letters, digits,
// underscore and punctuation are involved (word chars: JS [A-Za-z0-9_],
// PG [[:alnum:]_]). The cases below are MEASURED for the JS layer; the
// PG side is reasoned from documented \m..\M semantics, not executed
// here (no Postgres in this sandbox).

test("parity: punctuation adjacency blocks in both layers", () => {
  for (const t of ["(sex) sim", "sex, lies & tape", "porn.", "Taboo!", "nsfw/zone", "sex-positive stories"]) {
    assert.equal(isAdultTitle(t), true, t);
  }
});

test("parity: digits are word characters in both layers (no boundary)", () => {
  // "sex2" has no word boundary between x and 2 in JS or PG.
  for (const t of ["sex2 education", "Project XXX2026", "2sexy", "futa5"]) {
    assert.equal(isAdultTitle(t), false, t);
  }
  // ...but a digit SEPARATED by punctuation/space still blocks in both.
  assert.equal(isAdultTitle("XXX 2026"), true);
});

test("parity: underscore is a word character in both layers (no boundary)", () => {
  for (const t of ["taboo_university_two", "_sex_", "dev_porn_build"]) {
    assert.equal(isAdultTitle(t), false, t);
  }
});

test("DOCUMENTED DIVERGENCE: non-ASCII letters — JS blocks, PG (UTF-8 locale) would not", () => {
  // é/ñ are word chars to Postgres' [[:alnum:]_] under a UTF-8 ctype
  // but NOT to JS \b, so the function layer sees a boundary and blocks
  // while the DB gate would pass. PG word-chars are a SUPERSET of JS
  // word-chars, so JS matches are a superset of PG matches: the
  // function layer can only over-block relative to the migration,
  // never leak. Direction is protective; measured here for JS only —
  // PG behavior is reasoned, UNVERIFIED on the live database.
  assert.equal(isAdultTitle("tabooé"), true); // JS: blocked; PG would pass
  assert.equal(isAdultTitle("ñsexñ"), true); // JS: blocked; PG would pass
});

test("measured limit: the list is ASCII words — confusable/fullwidth spellings pass BOTH layers", () => {
  // Neither this regex nor the migration's matches non-ASCII spellings
  // of the listed words. Out of scope of the founder-approved list.
  assert.equal(isAdultTitle("ＳＥＸ Resort"), false);
  assert.equal(isAdultTitle("ѕex saga"), false); // Cyrillic ѕ
});

console.log(`\n${passed} tests passed`);
