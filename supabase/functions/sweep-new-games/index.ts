// sweep-new-games v3 — keeps HyperHunt on top of newly announced games.
// STANDING RULE (Cody, 2026-12-20): every newly announced game should be in
// the catalog, Game Awards reveals included.
//
// Sweep (cron, every 3 hours, no body):
//   A) IGDB entries created in the last 14 days with some hype (>= 2 follows)
//   B) IGDB's most-anticipated upcoming / TBA games (hype >= 10)
//   Each candidate needs a cover, a platform, an announced status (not
//   cancelled / rumored / offline / delisted) and passes the adult filter.
//   Deduped against the catalog by igdb_id, Steam app id and normalized title
//   (roman numerals and trailing "(...)" ignored).
//   INSERT ONLY: never updates, overwrites or deletes an existing game.
//   New rows have best_price null, so the app shows TBA until a real price
//   is found by the price jobs.
// Watchlist: config row `sweep_extra_igdb_ids` (JSON array of IGDB ids, set
//   by the service role only) is added on each sweep, same checks. Used to
//   backfill showcase reveals (2026 Game Awards) that have no hype yet.
// Preview (read-only): { titles: [...] } shows catalog + IGDB matches.
// Turn off: select cron.unschedule('sweep-new-games');
import { createClient } from "npm:@supabase/supabase-js@2";
import { BLOCKED_TITLE } from "../_shared/adult.ts";

const MAX_INSERTS_PER_RUN = 60;
const IGDB_TYPES = "(0,4,8,9,10,11)"; // main, standalone exp, remake, remaster, expanded, port
const BAD_STATUS = new Set([5, 6, 7, 8]); // offline, cancelled, rumored, delisted
// Shared list (now includes `taboo`) — see ../_shared/adult.ts.

const IGDB_GENRE: Record<string, string> = {
  "Adventure": "adventure", "Role-playing (RPG)": "role-playing-games-rpg",
  "Shooter": "shooter", "Strategy": "strategy", "Real Time Strategy (RTS)": "strategy",
  "Turn-based strategy (TBS)": "strategy", "Indie": "indie", "Simulator": "simulation",
  "Puzzle": "puzzle", "Platform": "platformer", "Racing": "racing", "Sport": "sports",
  "Fighting": "fighting", "Arcade": "arcade", "Card & Board Game": "card",
  "Hack and slash/Beat 'em up": "action", "Tactical": "strategy", "Music": "casual",
};
const IGDB_THEME: Record<string, string> = {
  "Horror": "horror", "Open world": "open-world", "Survival": "survival",
  "Sandbox": "sandbox", "Action": "action",
};
const IGDB_STATUS_FLAG: Record<number, string> = { 2: "alpha", 3: "beta", 4: "early-access" };
const FIELDS =
  "id,name,first_release_date,game_status,genres.name,themes.name,platforms.abbreviation,cover.image_id,game_type,created_at,hypes,version_parent,external_games.uid,external_games.external_game_source,external_games.category";

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
}

const ROMAN: Record<string, string> = { ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9" };
function norm(t: string): string {
  return t.toLowerCase()
    .replace(/\s*\([^)]*\)\s*$/, "") // "Exodus (Archetype Entertainment)" == "Exodus"
    .replace(/[™®©]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/^the /, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ").map((w) => ROMAN[w] ?? w).join(" "); // "Lords of the Fallen II" == "... 2"
}

// deno-lint-ignore no-explicit-any
function steamIdOf(g: any): number | null {
  for (const e of g.external_games ?? []) {
    const src = Number(e?.external_game_source ?? e?.category ?? 0);
    const uid = Number(e?.uid);
    if (src === 1 && uid > 0) return uid;
  }
  return null;
}

function mapIgdbPlatform(abbr: string): string | null {
  const a = abbr.toLowerCase();
  if (/^(pc|win|linux|mac)/.test(a)) return "pc";
  if (/ps|playstation/.test(a)) return "playstation";
  if (/xbox|xone|x360|series/.test(a)) return "xbox";
  if (/switch|nsw/.test(a)) return "nintendo-switch";
  if (/ios|android/.test(a)) return "mobile";
  return null;
}

// deno-lint-ignore no-explicit-any
function statusOf(g: any): number | null {
  return typeof g.game_status === "number" ? g.game_status
    : (typeof g.game_status?.id === "number" ? g.game_status.id : null);
}

// deno-lint-ignore no-explicit-any
function mapIgdb(g: any) {
  if (!g?.name || BLOCKED_TITLE.test(String(g.name))) return null;
  if (!g.cover?.image_id) return null; // standing rule: every game has a picture
  const genres = new Set<string>();
  for (const x of g.genres ?? []) {
    const m = IGDB_GENRE[String(x?.name ?? "")];
    if (m) genres.add(m);
  }
  for (const x of g.themes ?? []) {
    const name = String(x?.name ?? "");
    if (name === "Erotic") return null;
    const m = IGDB_THEME[name];
    if (m) genres.add(m);
  }
  const platforms = [...new Set(
    (g.platforms ?? [])
      .map((p: { abbreviation?: string }) => mapIgdbPlatform(String(p?.abbreviation ?? "")))
      .filter(Boolean),
  )];
  const st = statusOf(g);
  const flags: string[] = [];
  if (st !== null && IGDB_STATUS_FLAG[st]) flags.push(IGDB_STATUS_FLAG[st]);
  return {
    title: String(g.name),
    slug: `${String(g.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}-igdb${g.id}`,
    release_date: g.first_release_date
      ? new Date(Number(g.first_release_date) * 1000).toISOString().slice(0, 10)
      : null,
    cover_url: `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg`,
    genres: [...genres],
    platforms,
    flags,
    igdb_id: Number(g.id),
    steam_app_id: steamIdOf(g),
    best_price: null,
    metadata_refreshed_at: new Date().toISOString(),
  };
}

// deno-lint-ignore no-explicit-any
async function igdbToken(supabase: any): Promise<string | null> {
  const id = Deno.env.get("IGDB_CLIENT_ID");
  const secret = Deno.env.get("IGDB_CLIENT_SECRET");
  if (!id || !secret) return null;
  const { data: tok } = await supabase.from("config").select("value").eq("key", "igdb_token").maybeSingle();
  const { data: exp } = await supabase.from("config").select("value").eq("key", "igdb_token_expiry").maybeSingle();
  if (tok?.value && exp?.value && Date.parse(exp.value) > Date.now() + 60000) return tok.value;
  const res = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${id}&client_secret=${secret}&grant_type=client_credentials`,
    { method: "POST" },
  );
  if (!res.ok) return null;
  const body = await res.json();
  const token = String(body.access_token ?? "");
  if (!token) return null;
  const expiry = new Date(Date.now() + Number(body.expires_in ?? 3600) * 1000).toISOString();
  await supabase.from("config").upsert([
    { key: "igdb_token", value: token, description: "IGDB app token (auto)" },
    { key: "igdb_token_expiry", value: expiry, description: "IGDB token expiry (auto)" },
  ], { onConflict: "key" });
  return token;
}

// deno-lint-ignore no-explicit-any
async function igdb(token: string, body: string): Promise<any[]> {
  const r = await fetch("https://api.igdb.com/v4/games", {
    method: "POST",
    headers: {
      "Client-ID": Deno.env.get("IGDB_CLIENT_ID")!,
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
    },
    body,
  });
  if (!r.ok) throw new Error(`igdb ${r.status}: ${(await r.text()).slice(0, 200)}`);
  await new Promise((res) => setTimeout(res, 300)); // stay under 4 req/s
  return await r.json();
}

// deno-lint-ignore no-explicit-any
async function loadCatalog(supabase: any) {
  const byTitle = new Map<string, { id: string; title: string }>();
  const igdbIds = new Set<number>();
  const steamIds = new Set<number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("games")
      .select("id, title, igdb_id, steam_app_id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const g of data ?? []) {
      byTitle.set(norm(String(g.title)), { id: g.id, title: g.title });
      if (g.igdb_id) igdbIds.add(Number(g.igdb_id));
      if (g.steam_app_id) steamIds.add(Number(g.steam_app_id));
    }
    if (!data || data.length < 1000) break;
  }
  return { byTitle, igdbIds, steamIds };
}

// deno-lint-ignore no-explicit-any
function eligible(g: any, nowSec: number): boolean {
  if (g.version_parent) return false;
  const st = statusOf(g);
  if (st !== null && BAD_STATUS.has(st)) return false;
  if (!g.cover?.image_id) return false;
  // newly revealed games often have no platforms yet; watchlist entries are hand-checked
  if (!g._watch && !(g.platforms ?? []).length) return false;
  // TBA zombies: no date and on IGDB for more than 2 years
  // (big games keep hype; watchlist entries are hand-checked)
  if (!g._watch && Number(g.hypes ?? 0) < 30 && !g.first_release_date &&
    Number(g.created_at ?? 0) < nowSec - 2 * 365 * 86400) return false;
  return true;
}

// deno-lint-ignore no-explicit-any
async function insertNew(supabase: any, cands: any[], cat: Awaited<ReturnType<typeof loadCatalog>>, limit: number) {
  const added: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];
  for (const g of cands) {
    if (added.length >= limit) break;
    const row = mapIgdb(g);
    if (!row) { skipped.push(`${g.name} (no picture or filtered)`); continue; }
    if (cat.igdbIds.has(row.igdb_id)) continue;
    if (row.steam_app_id && cat.steamIds.has(row.steam_app_id)) { skipped.push(`${row.title} (Steam id already in catalog)`); continue; }
    if (cat.byTitle.has(norm(row.title))) {
      // a remake shares its original's name: keep both, label the new one
      // (re-runs are caught by the igdb_id check above)
      if (g.game_type !== 8) { if (g._watch) skipped.push(`${row.title} (title already in catalog)`); continue; }
      row.title = `${row.title} (Remake)`;
      row.slug = row.slug.replace(`-igdb${g.id}`, `-remake-igdb${g.id}`);
    }
    const { error } = await supabase.from("games").insert(row);
    if (error) { errors.push(`${row.title}: ${error.message}`); continue; }
    cat.igdbIds.add(row.igdb_id);
    cat.byTitle.set(norm(row.title), { id: "", title: row.title });
    if (row.steam_app_id) cat.steamIds.add(row.steam_app_id);
    added.push(row.release_date ? `${row.title} (${row.release_date})` : `${row.title} (TBA)`);
  }
  return { added, skipped, errors };
}

Deno.serve(async (req: Request) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* cron sends {} */ }

  const token = await igdbToken(supabase);
  if (!token) return json({ error: "IGDB credentials unavailable" }, 500);
  const nowSec = Math.floor(Date.now() / 1000);

  // ---------- read-only preview ----------
  if (Array.isArray(body?.titles)) {
    const { data: pv } = await supabase.from("config").select("value").eq("key", "last_new_games_preview").maybeSingle();
    if (pv && Date.now() - Date.parse(pv.value) < 30 * 1000) return json({ error: "try again in 30 seconds" }, 429);
    await supabase.from("config").upsert({ key: "last_new_games_preview", value: new Date().toISOString(),
      description: "set by sweep-new-games edge function" }, { onConflict: "key" });
    const cat = await loadCatalog(supabase);
    const out = [];
    for (const raw of (body.titles as string[]).slice(0, 80)) {
      const q = String(raw).replace(/"/g, "").trim();
      const nq = norm(q);
      const local = cat.byTitle.get(nq) ??
        [...cat.byTitle.entries()].find(([k]) => k.startsWith(nq + " "))?.[1];
      let hits: unknown[] = [];
      try {
        hits = await igdb(token, `search "${q}"; fields ${FIELDS}; where game_type = ${IGDB_TYPES}; limit 6;`);
      } catch (e) { hits = [{ error: String(e) }]; }
      out.push({
        query: q,
        in_catalog: local?.title ?? null,
        // deno-lint-ignore no-explicit-any
        igdb: (hits as any[]).map((g) => ({
          id: g.id, name: g.name, error: g.error,
          date: g.first_release_date ? new Date(g.first_release_date * 1000).toISOString().slice(0, 10) : null,
          created: g.created_at ? new Date(g.created_at * 1000).toISOString().slice(0, 10) : null,
          status: statusOf(g), type: g.game_type, hypes: g.hypes ?? 0,
          cover: !!g.cover?.image_id, platforms: (g.platforms ?? []).length,
          steam: steamIdOf(g),
          in_catalog: cat.igdbIds.has(Number(g.id)) || cat.byTitle.has(norm(String(g.name ?? ""))) ||
            (steamIdOf(g) !== null && cat.steamIds.has(steamIdOf(g)!)),
        })),
      });
    }
    return json({ results: out });
  }

  // ---------- scheduled sweep ----------
  const { data: cfg } = await supabase.from("config").select("value").eq("key", "last_new_games_sweep").maybeSingle();
  if (cfg && Date.now() - Date.parse(cfg.value) < 20 * 60 * 1000) {
    return json({ skipped: "swept less than 20 minutes ago" });
  }
  await supabase.from("config").upsert({
    key: "last_new_games_sweep", value: new Date().toISOString(),
    description: "set by sweep-new-games edge function",
  }, { onConflict: "key" });

  const errors: string[] = [];
  // deno-lint-ignore no-explicit-any
  let cands: any[] = [];
  try {
    const recent = await igdb(token,
      `fields ${FIELDS}; where game_type = ${IGDB_TYPES} & version_parent = null & cover != null & created_at > ${nowSec - 14 * 86400} & hypes >= 2; sort hypes desc; limit 200;`);
    const anticipated = await igdb(token,
      `fields ${FIELDS}; where game_type = ${IGDB_TYPES} & version_parent = null & cover != null & (first_release_date > ${nowSec} | first_release_date = null) & hypes >= 10; sort hypes desc; limit 300;`);
    // watchlist (service-role-only config row)
    // deno-lint-ignore no-explicit-any
    let extra: any[] = [];
    const { data: wl } = await supabase.from("config").select("value").eq("key", "sweep_extra_igdb_ids").maybeSingle();
    let ids: number[] = [];
    try { ids = (JSON.parse(wl?.value ?? "[]") as unknown[]).map(Number).filter((n) => n > 0).slice(0, 100); } catch (_) { /* bad list */ }
    if (ids.length) {
      extra = await igdb(token, `fields ${FIELDS}; where id = (${ids.join(",")}); limit 100;`);
      for (const g of extra) { g.hypes = Math.max(Number(g.hypes ?? 0), 1000); g._watch = true; } // watchlist goes first
    }
    const seen = new Set<number>();
    for (const g of [...extra, ...recent, ...anticipated]) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      if (eligible(g, nowSec)) cands.push(g);
    }
    // most anticipated first, so a capped run adds the games people care about
    cands.sort((a, b) => (b.hypes ?? 0) - (a.hypes ?? 0));
  } catch (e) {
    errors.push(String(e));
    cands = [];
  }

  const cat = await loadCatalog(supabase);
  const res = await insertNew(supabase, cands, cat, MAX_INSERTS_PER_RUN);
  const summary = { candidates: cands.length, added: res.added.length, titles: res.added, skipped: res.skipped, errors: [...errors, ...res.errors] };
  await supabase.from("config").upsert({
    key: "last_new_games_sweep_result",
    value: JSON.stringify({ at: new Date().toISOString(), added: res.added.length, errors: summary.errors.length }),
    description: "set by sweep-new-games edge function",
  }, { onConflict: "key" });
  return json(summary);
});
