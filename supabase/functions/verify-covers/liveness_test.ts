// Regression tests for cover liveness (the "Nightwire" class).
// Run with no installs:
//   node --experimental-strip-types supabase/functions/verify-covers/liveness_test.ts
import assert from "node:assert/strict";
import { imageAlive, sniffImage, type FetchLike, type MinimalResponse } from "./liveness.ts";

let passed = 0;
function test(name: string, fn: () => Promise<void> | void) {
  return Promise.resolve(fn()).then(() => { passed++; console.log(`ok - ${name}`); });
}

const UA = { "User-Agent": "test" };

const JPEG = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const BMP = new Uint8Array([0x42, 0x4D, 0x76, 0x02]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
const AVIF = new Uint8Array([0x00, 0x00, 0x00, 0x1C, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
const HTML = new Uint8Array([...new TextEncoder().encode("<!DOCTYPE html><html>")]);

function resp(status: number, contentType: string | null, body?: Uint8Array): MinimalResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => (n.toLowerCase() === "content-type" ? contentType : null) },
    ...(body !== undefined
      ? { arrayBuffer: () => Promise.resolve(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer) }
      : {}),
  };
}
const always = (r: MinimalResponse): FetchLike => () => Promise.resolve(r);

// Fetch stub that records calls: HEAD answer first, then the sniff GET answer.
function headThenGet(head: MinimalResponse, get: MinimalResponse) {
  const calls: { method: string; range: string | null }[] = [];
  const f: FetchLike = (_u, init) => {
    calls.push({ method: init?.method ?? "GET", range: init?.headers?.Range ?? null });
    return Promise.resolve(calls.length === 1 ? head : get);
  };
  return { f, calls };
}

// ---------- sniffImage ----------
await test("magic bytes: JPEG/PNG/GIF/BMP/WebP/AVIF recognized, HTML and junk not", () => {
  for (const good of [JPEG, PNG, GIF, BMP, WEBP, AVIF]) assert.equal(sniffImage(good), true);
  assert.equal(sniffImage(HTML), false);
  assert.equal(sniffImage(new Uint8Array(0)), false);
  assert.equal(sniffImage(new Uint8Array([0x00, 0x01, 0x02, 0x03])), false);
});

// ---------- clear-cut cases (one HEAD, no sniff GET) ----------
await test("working image (200 image/jpeg) is alive with a single HEAD", async () => {
  const { f, calls } = headThenGet(resp(200, "image/jpeg"), resp(500, null));
  assert.equal(await imageAlive("u", f, UA), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "HEAD");
});

await test("plain 404 is dead", async () => {
  assert.equal(await imageAlive("u", always(resp(404, "text/html")), UA), false);
});

await test("REGRESSION (Nightwire class): 200 serving text/html is DEAD", async () => {
  assert.equal(await imageAlive("u", always(resp(200, "text/html; charset=utf-8")), UA), false);
  assert.equal(await imageAlive("u", always(resp(200, "text/plain")), UA), false);
  assert.equal(await imageAlive("u", always(resp(200, "application/json")), UA), false);
});

await test("5xx and 3xx-not-followed are dead", async () => {
  assert.equal(await imageAlive("u", always(resp(503, "text/html")), UA), false);
  assert.equal(await imageAlive("u", always(resp(302, null)), UA), false);
});

await test("network errors are dead, never thrown", async () => {
  const boom: FetchLike = () => Promise.reject(new Error("ECONNRESET"));
  assert.equal(await imageAlive("u", boom, UA), false);
});

// ---------- ambiguous content type: the bounded sniff GET decides ----------
await test("octet-stream hiding a real JPEG is alive (sniffed via ranged GET)", async () => {
  const { f, calls } = headThenGet(resp(200, "application/octet-stream"), resp(206, "application/octet-stream", JPEG));
  assert.equal(await imageAlive("u", f, UA), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].range, "bytes=0-31"); // bounded
});

await test("REGRESSION: octet-stream hiding an HTML error page is DEAD", async () => {
  // Previously blessed blind — an error blob served as octet-stream.
  const { f } = headThenGet(resp(200, "application/octet-stream"), resp(200, "application/octet-stream", HTML));
  assert.equal(await imageAlive("u", f, UA), false);
});

await test("REGRESSION: missing content-type no longer blesses HTML", async () => {
  // Previously lenient (alive) — a soft-404 host omitting CT on HEAD slipped through.
  const { f } = headThenGet(resp(200, null), resp(200, null, HTML));
  assert.equal(await imageAlive("u", f, UA), false);
});

await test("missing content-type with real PNG bytes is alive", async () => {
  const { f } = headThenGet(resp(200, ""), resp(206, null, PNG));
  assert.equal(await imageAlive("u", f, UA), true);
});

await test("sniff GET failing, erroring, empty or byte-less means dead", async () => {
  const { f: f1 } = headThenGet(resp(200, null), resp(403, null, HTML));
  assert.equal(await imageAlive("u", f1, UA), false);
  const { f: f2 } = headThenGet(resp(200, null), resp(200, null, new Uint8Array(0)));
  assert.equal(await imageAlive("u", f2, UA), false);
  const { f: f3 } = headThenGet(resp(200, null), resp(200, null)); // no arrayBuffer at all
  assert.equal(await imageAlive("u", f3, UA), false);
  let first = true;
  const f4: FetchLike = () => first ? (first = false, Promise.resolve(resp(200, null))) : Promise.reject(new Error("reset"));
  assert.equal(await imageAlive("u", f4, UA), false);
});

await test("server ignoring Range (full 200 body) still sniffs fine", async () => {
  const big = new Uint8Array(4096); big.set(JPEG, 0);
  const { f } = headThenGet(resp(200, "binary/octet-stream"), resp(200, null, big));
  assert.equal(await imageAlive("u", f, UA), true);
});

// ---------- HEAD 405/501 fallback ----------
await test("HEAD 405/501 falls back to GET and judges THAT answer", async () => {
  for (const code of [405, 501]) {
    const { f, calls } = headThenGet(resp(code, null), resp(200, "image/webp"));
    assert.equal(await imageAlive("u", f, UA), true);
    assert.deepEqual(calls.map((c) => c.method), ["HEAD", "GET"]);
  }
  const { f: f2 } = headThenGet(resp(405, null), resp(200, "text/html"));
  assert.equal(await imageAlive("u", f2, UA), false);
});

console.log(`\n${passed} tests passed`);
