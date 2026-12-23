// verify-covers v4 — STANDING RULE: every listed game shows its real,
// WORKING cover art. Steam serves new titles only from hashed asset URLs,
// so a constructed .../steam/apps/<id>/header.jpg can 404 for them.
// Each pass (never-checked first, then 7-day recheck):
//   broken cover  -> repair from Steam appdetails' header_image (the
//                    authoritative URL), else IGDB cover, else CheapShark
//                    thumb; nothing found anywhere -> cover_url null (the
//                    feeds hide pictureless games, never a broken tile).
//   RAWG screenshot (alive but not cover art) -> upgraded the same way;
//                    kept only if no real art exists.
// v3: the games select is paginated (PostgREST caps one query at 1000
// rows; past that cap, games were invisible to the sweep).
// v4: deliberate hides write cover_url = '' (not null) — null is the
// "accidental wipe" signal that the keep-cover trigger restores.
// Tracked in source_checks (source 'cover'). Cron: hourly.
// Turn off: select cron.unschedule('verify-covers');
// v5 (NOT yet deployed): hardened liveness — see ./liveness.ts.
import { createClient } from "npm:@supabase/supabase-js@2";
import { imageAlive } from "./liveness.ts";

const UA = { "User-Agent": "HyperHunt/0.8 (cover verify)" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
}

// v5: liveness moved to ./liveness.ts and hardened — a 200 that isn't
// an image (CDN soft-404 HTML page, redirect to an error page) now
// counts as DEAD. This closes the Nightwire class: the verifier can no
// longer re-bless a dead cover because the CDN answered 200-with-HTML.
const alive = (url: string) => imageAlive(url, fetch, UA);

async function steamHeaderImage(appId: number): Promise<string | null> {
  try {
    const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`, { headers: UA });
    if (!r.ok) return null;
    const b = await r.json();
    const e = b?.[String(appId)];
    return e?.success && e?.data?.header_image ? String(e.data.header_image) : null;
  } catch (_) { return null; }
}

Deno.serve(async (req: Request) => {
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* cron */ }
  const limit = Math.max(1, Math.min(Number(body?.limit ?? 60), 150));
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // deno-lint-ignore no-explicit-any
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data: rows } = await sb.from("games")
      .select("id,title,cover_url,steam_app_id,igdb_id,cheapshark_game_id")
      .not("cover_url", "is", null).neq("cover_url", "").range(from, from + 999);
    all.push(...(rows ?? []));
    if (!rows || rows.length < 1000) break;
  }
  const cutoff = new Date(Date.now() - 7 * 86400000).toISOString();
  const checked = new Map<string, string>();
  for (let i = 0; i < all.length; i += 200) {
    const { data } = await sb.from("source_checks").select("game_id, checked_at")
      .eq("source", "cover").in("game_id", all.slice(i, i + 200).map((g) => g.id));
    for (const c of data ?? []) checked.set(c.game_id, c.checked_at);
  }
  const targets = all
    .sort((a, b) => (checked.get(a.id) ?? "").localeCompare(checked.get(b.id) ?? ""))
    .filter((g) => !checked.has(g.id) || checked.get(g.id)! < cutoff)
    .slice(0, limit);

  let ok = 0, repaired = 0, upgraded = 0, hidden = 0;
  const fixes: string[] = [];
  for (const g of targets) {
    const isScreenshot = String(g.cover_url).includes("media.rawg.io");
    const isAlive = await alive(String(g.cover_url));
    let note = "ok";
    if (isAlive && !isScreenshot) { ok++; }
    else {
      // broken, or alive-but-screenshot: find real art
      let cover: string | null = null;
      if (g.steam_app_id) {
        cover = await steamHeaderImage(Number(g.steam_app_id));
        await sleep(350); // stay well under Steam's rate limit
      }
      if (!cover && g.igdb_id) {
        const { data: tok } = await sb.from("config").select("value").eq("key", "igdb_token").maybeSingle();
        if (tok?.value) {
          try {
            const r = await fetch("https://api.igdb.com/v4/games", {
              method: "POST",
              headers: { "Client-ID": Deno.env.get("IGDB_CLIENT_ID")!, Authorization: `Bearer ${tok.value}`, Accept: "application/json" },
              body: `fields cover.image_id; where id = ${Number(g.igdb_id)};`,
            });
            if (r.ok) {
              const h = (await r.json())?.[0];
              if (h?.cover?.image_id) cover = `https://images.igdb.com/igdb/image/upload/t_cover_big/${h.cover.image_id}.jpg`;
            }
            await sleep(300);
          } catch (_) { /* */ }
        }
      }
      if (!cover && g.cheapshark_game_id && !isScreenshot) {
        try {
          const r = await fetch(`https://www.cheapshark.com/api/1.0/games?id=${Number(g.cheapshark_game_id)}`, { headers: UA });
          if (r.ok) { const b = await r.json(); if (b?.info?.thumb) cover = String(b.info.thumb); }
          await sleep(300);
        } catch (_) { /* */ }
      }
      if (cover && cover !== g.cover_url && await alive(cover)) {
        await sb.from("games").update({ cover_url: cover }).eq("id", g.id);
        if (isAlive) { upgraded++; note = "upgraded from screenshot"; }
        else { repaired++; note = "repaired"; }
        if (fixes.length < 20) fixes.push(g.title);
      } else if (isAlive) {
        ok++; note = "screenshot kept (no real art found)";
      } else if (!cover) {
        // no real art anywhere: hide rather than show a broken tile
        // ('' = deliberate hide; null would be restored by the keep trigger)
        await sb.from("games").update({ cover_url: "" }).eq("id", g.id);
        hidden++; note = "hidden (no art found)";
      } else { note = "replacement also dead"; }
    }
    await sb.from("source_checks").upsert(
      { game_id: g.id, source: "cover", checked_at: new Date().toISOString(), note },
      { onConflict: "game_id,source" });
  }
  return json({ considered: all.length, checked: targets.length, ok, repaired, upgraded, hidden, fixes });
});
