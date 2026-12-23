// Cover liveness check — pure logic with an injectable fetch, so the
// Nightwire class of failure is pinned by offline tests.
//
// Lesson (2026-12-21, "Nightwire"): the verifier graded a dead legacy
// Steam URL "ok" while a direct GET returned 404 text/html. `r.ok`
// alone cannot be trusted for images: CDNs answer soft-404s — HTTP 200
// carrying an HTML error page — and `redirect: "follow"` happily lands
// on one. A cover is only alive when the server's answer LOOKS LIKE AN
// IMAGE. Decision ladder:
//   1. not 2xx (after a GET retry on HEAD 405/501)      -> dead
//   2. content-type image/*                             -> alive
//   3. content-type html / text / json / anything else  -> dead (soft 404)
//   4. content-type MISSING or octet-stream/binary      -> ambiguous:
//      one bounded GET (Range: bytes=0-31) and the first bytes decide —
//      real image magic (JPEG/PNG/GIF/WebP/BMP/AVIF/HEIC) -> alive,
//      anything else (an HTML error page in disguise)     -> dead.
// The sniff GET only fires on the ambiguous paths; every art host the
// pipeline actually uses (steamstatic, IGDB, CheapShark CDNs) sends
// image/*, so steady-state load stays one HEAD per cover. Failing
// closed is safe: a wrongly-dead verdict just makes the verifier look
// for better art, and hiding ('') happens only when every source fails.
// Used for both decisions: grading an existing cover and accepting a
// replacement before it is written.

export type MinimalResponse = {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  arrayBuffer?: () => Promise<ArrayBuffer>;
};
// deno-lint-ignore no-explicit-any
export type FetchLike = (url: string, init?: any) => Promise<MinimalResponse>;

// First-bytes image signatures. 32 bytes cover all of them.
export function sniffImage(b: Uint8Array): boolean {
  if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return true; // JPEG
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return true; // PNG
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return true; // GIF8
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return true; // RIFF....WEBP
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4D) return true; // BMP
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) { // ....ftyp
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]).toLowerCase();
    if (brand.startsWith("avi") || brand.startsWith("hei") || brand.startsWith("mif")) return true; // AVIF/HEIC
  }
  return false;
}

export async function imageAlive(
  url: string,
  fetchFn: FetchLike,
  headers: Record<string, string>,
): Promise<boolean> {
  try {
    let r = await fetchFn(url, { method: "HEAD", headers, redirect: "follow" });
    if (r.status === 405 || r.status === 501) {
      r = await fetchFn(url, { headers, redirect: "follow" });
    }
    if (!r.ok) return false;
    const ct = (r.headers?.get("content-type") ?? "").trim().toLowerCase();
    if (ct.startsWith("image/")) return true;
    const ambiguous = !ct ||
      ct.startsWith("application/octet-stream") || ct.startsWith("binary/");
    if (!ambiguous) return false; // html/text/json 200 = soft 404
    // Ambiguous: the first bytes decide. Bounded by Range; even a
    // server that ignores Range only hands us one image-sized body,
    // and this path never fires for well-behaved art hosts.
    const g = await fetchFn(url, {
      headers: { ...headers, Range: "bytes=0-31" },
      redirect: "follow",
    });
    if (!g.ok || typeof g.arrayBuffer !== "function") return false;
    const bytes = new Uint8Array((await g.arrayBuffer()).slice(0, 32));
    return sniffImage(bytes);
  } catch (_) {
    return false;
  }
}
