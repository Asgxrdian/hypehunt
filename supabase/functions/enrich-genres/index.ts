// enrich-genres v6 (2026-12-21; v6 replaces only its own igdb/steamspy tags; v5 editions/bundles with no store link are looked up by their base title (exact match only); v2 read-only preview mode, v3 open world/sandbox need half the top tag's votes, v4 other tags need a quarter; Steam's 'Immersive Sim' tag ignored, players use it loosely) — adds genre + subgenre evidence to
// public.game_genre_tags so close matches can surface (e.g. a Soulslike
// counts toward Action and RPG). Never writes games.genres (refresh-catalog
// owns it); games.main_genres/subgenres/close_genres are derived by DB triggers.
// Sources (free, no new keys): SteamSpy community tags (only well-voted ones),
// IGDB genres/themes/keywords (existing IGDB secrets), CheapShark id -> Steam id.
import { createClient } from "npm:@supabase/supabase-js@2";

const UA = { "User-Agent": "HyperHunt/0.8 (genre enrichment)" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
}

// Steam store genres + community tags -> catalog slug (lower-case keys)
const STEAM_TAG: Record<string, string> = {
  "action": "action", "adventure": "adventure", "rpg": "role-playing-games-rpg",
  "strategy": "strategy", "simulation": "simulation", "casual": "casual", "indie": "indie",
  "racing": "racing", "sports": "sports", "massively multiplayer": "massively-multiplayer",
  "shooter": "shooter", "puzzle": "puzzle", "platformer": "platformer", "fighting": "fighting",
  "horror": "horror", "survival": "survival", "arcade": "arcade", "card game": "card",
  "board game": "board-games", "education": "educational",
  "souls-like": "souls-like", "soulslike": "souls-like", "action rpg": "action-rpg", "jrpg": "jrpg",
  "tactical rpg": "tactical-rpg", "dungeon crawler": "dungeon-crawler", "mmorpg": "mmorpg",
  "open world": "open-world", "sandbox": "sandbox", "story rich": "story-rich",
  "metroidvania": "metroidvania", "2d platformer": "2d-platformer", "3d platformer": "3d-platformer",
  "puzzle platformer": "puzzle-platformer", "roguelike": "roguelike", "traditional roguelike": "roguelike",
  "roguelite": "roguelite", "action roguelike": "roguelite", "hack and slash": "hack-and-slash",
  "character action game": "hack-and-slash", "beat 'em up": "beat-em-up", "stealth": "stealth",
  "survival horror": "survival-horror",
  "psychological horror": "psychological-horror", "base building": "base-building",
  "fps": "fps", "third-person shooter": "third-person-shooter", "hero shooter": "hero-shooter",
  "looter shooter": "looter-shooter", "extraction shooter": "extraction-shooter",
  "battle royale": "battle-royale", "shoot 'em up": "shmup", "bullet hell": "shmup",
  "run and gun": "run-and-gun", "rts": "rts", "turn-based strategy": "turn-based-strategy",
  "turn-based tactics": "tactical-rpg", "grand strategy": "grand-strategy", "4x": "4x",
  "tower defense": "tower-defense", "moba": "moba", "city builder": "city-builder",
  "colony sim": "colony-sim", "management": "management", "automation": "automation",
  "life sim": "life-sim", "farming sim": "farming-sim", "deckbuilding": "deckbuilder",
  "card battler": "card", "visual novel": "visual-novel", "point & click": "point-and-click",
  "party game": "party", "rhythm": "rhythm", "2d fighter": "fighting", "3d fighter": "fighting",
};
// Structural claims players care about get a higher bar (open world != sandbox).
const STRICT_TAGS = new Set(["open-world", "sandbox"]);

const IGDB_GENRE: Record<string, string[]> = {
  "Adventure": ["adventure"], "Role-playing (RPG)": ["role-playing-games-rpg"],
  "Shooter": ["shooter"], "Strategy": ["strategy"], "Real Time Strategy (RTS)": ["rts"],
  "Turn-based strategy (TBS)": ["turn-based-strategy"], "Indie": ["indie"],
  "Simulator": ["simulation"], "Puzzle": ["puzzle"], "Platform": ["platformer"],
  "Racing": ["racing"], "Sport": ["sports"], "Fighting": ["fighting"], "Arcade": ["arcade"],
  "Card & Board Game": ["card"], "Hack and slash/Beat 'em up": ["hack-and-slash"],
  "Tactical": ["strategy"], "Music": ["rhythm"], "Point-and-click": ["point-and-click"],
  "Visual Novel": ["visual-novel"], "MOBA": ["moba"], "Pinball": ["arcade"], "Quiz/Trivia": ["casual"],
};
const IGDB_THEME: Record<string, string> = {
  "Action": "action", "Horror": "horror", "Survival": "survival", "Open world": "open-world",
  "Sandbox": "sandbox", "Stealth": "stealth", "Party": "party", "Educational": "educational",
  "4X (explore, expand, exploit, and exterminate)": "4x",
};
const IGDB_KEYWORD: Record<string, string> = {
  "soulslike": "souls-like", "souls-like": "souls-like", "metroidvania": "metroidvania",
  "roguelike": "roguelike", "roguelite": "roguelite", "bullet hell": "shmup",
  "deck building": "deckbuilder", "deckbuilding": "deckbuilder", "deck-building": "deckbuilder",
  "jrpg": "jrpg", "battle royale": "battle-royale", "tower defense": "tower-defense",
  "city builder": "city-builder", "city-building": "city-builder", "immersive sim": "immersive-sim",
  "survival horror": "survival-horror", "dungeon crawler": "dungeon-crawler",
  "3d platformer": "3d-platformer", "2d platformer": "2d-platformer", "action rpg": "action-rpg",
  "platform fighter": "platform-fighter", "colony sim": "colony-sim", "farming": "farming-sim",
};


// "Far Cry 6 - Gold Edition" -> "Far Cry 6". Only edition words are cut.
const EDITION_RE = /\s*[-:\u2013\u2014]?\s*\b(digital deluxe|super deluxe|deluxe|gold|ultimate|complete|definitive|premium|special|legendary|game of the year|goty|anniversary|standard|elite|palace|ragnar[o\u00f6]?k|galactic|karakuri|voidfarer|digital extras|digital|originals|enhanced|remastered collection)\b.*$/i;
function baseTitle(t: string): string {
  return t.replace(/\((epic|ubisoft|steam)\)/ig, "").replace(/[\u2122\u00ae]/g, "").replace(EDITION_RE, "").replace(/\s+/g, " ").trim();
}
function normName(t: string): string {
  return t.toLowerCase().replace(/['\u2019\u2122\u00ae]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

// deno-lint-ignore no-explicit-any
async function igdbToken(supabase: any): Promise<string | null> {
  const id = Deno.env.get("IGDB_CLIENT_ID"), secret = Deno.env.get("IGDB_CLIENT_SECRET");
  if (!id || !secret) return null;
  const { data: tok } = await supabase.from("config").select("value").eq("key", "igdb_token").maybeSingle();
  const { data: exp } = await supabase.from("config").select("value").eq("key", "igdb_token_expiry").maybeSingle();
  if (tok?.value && exp?.value && Date.parse(exp.value) > Date.now() + 60000) return tok.value;
  const res = await fetch(`https://id.twitch.tv/oauth2/token?client_id=${id}&client_secret=${secret}&grant_type=client_credentials`, { method: "POST" });
  if (!res.ok) return null;
  const body = await res.json();
  const token = String(body.access_token ?? "");
  if (!token) return null;
  await supabase.from("config").upsert([
    { key: "igdb_token", value: token, description: "IGDB app token (auto)" },
    { key: "igdb_token_expiry", value: new Date(Date.now() + Number(body.expires_in ?? 3600) * 1000).toISOString(), description: "IGDB token expiry (auto)" },
  ], { onConflict: "key" });
  return token;
}

// deno-lint-ignore no-explicit-any
async function igdb(token: string, endpoint: string, q: string): Promise<any[] | null> {
  try {
    const r = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
      method: "POST",
      headers: { "Client-ID": Deno.env.get("IGDB_CLIENT_ID")!, "Authorization": `Bearer ${token}`, "Accept": "application/json" },
      body: q,
    });
    if (!r.ok) return null;
    return await r.json();
  } catch (_) { return null; }
}

// deno-lint-ignore no-explicit-any
function igdbSlugs(g: any): string[] {
  const out = new Set<string>();
  const genreNames = (g.genres ?? []).map((x: { name?: string }) => String(x?.name ?? ""));
  for (const n of genreNames) for (const s of IGDB_GENRE[n] ?? []) out.add(s);
  for (const t of g.themes ?? []) { const s = IGDB_THEME[String(t?.name ?? "")]; if (s) out.add(s); }
  for (const k of g.keywords ?? []) { const s = IGDB_KEYWORD[String(k?.name ?? "").toLowerCase()]; if (s) out.add(s); }
  const persp = (g.player_perspectives ?? []).map((x: { name?: string }) => String(x?.name ?? ""));
  if (genreNames.includes("Shooter")) {
    if (persp.includes("First person")) out.add("fps");
    else if (persp.includes("Third person")) out.add("third-person-shooter");
  }
  const modes = (g.game_modes ?? []).map((x: { name?: string }) => String(x?.name ?? ""));
  if (modes.includes("Battle Royale")) out.add("battle-royale");
  if (modes.some((m: string) => m.startsWith("Massively Multiplayer"))) {
    out.add("massively-multiplayer");
    if (genreNames.includes("Role-playing (RPG)")) out.add("mmorpg");
  }
  if (genreNames.includes("Tactical") && genreNames.includes("Role-playing (RPG)")) out.add("tactical-rpg");
  return [...out];
}

// SteamSpy: store genres + community tags that enough players voted for.
async function steamspy(appId: number): Promise<{ slug: string; weight: number }[] | null> {
  try {
    const r = await fetch(`https://steamspy.com/api.php?request=appdetails&appid=${appId}`, { headers: UA });
    if (!r.ok) return null;
    const b = await r.json();
    const out = new Map<string, number>();
    for (const g of String(b?.genre ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)) {
      const s = STEAM_TAG[g]; if (s) out.set(s, 1);
    }
    const tags = (b?.tags && typeof b.tags === "object" && !Array.isArray(b.tags)) ? b.tags : {};
    const entries = Object.entries(tags as Record<string, number>).map(([n, v]) => [n, Number(v)] as const)
      .sort((a, c) => c[1] - a[1]).slice(0, 20);
    const top = entries[0]?.[1] ?? 0;
    for (const [name, votes] of entries) {
      const s = STEAM_TAG[name.toLowerCase()];
      if (!s || top <= 0) continue;
      const share = votes / top;
      const bar = STRICT_TAGS.has(s) ? 0.5 : 0.25;
      if (share >= bar && votes >= 3) out.set(s, Math.max(out.get(s) ?? 0, Math.round(share * 100) / 100));
    }
    return [...out].map(([slug, weight]) => ({ slug, weight }));
  } catch (_) { return null; }
}

Deno.serve(async (req: Request) => {
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* */ }
  const limit = Math.max(1, Math.min(Number(body?.limit ?? 40), 80));
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Read-only preview: {"preview_steam":[appid,...]} -> what tags would be stored. Writes nothing.
  if (Array.isArray(body?.preview_steam)) {
    const ids = body.preview_steam.map(Number).filter((n: number) => n > 0).slice(0, 10);
    const token = await igdbToken(supabase);
    const out: Record<string, unknown> = {};
    // deno-lint-ignore no-explicit-any
    let ext: any[] | null = null;
    if (token) {
      const uids = ids.map((i: number) => `"${i}"`).join(",");
      ext = await igdb(token, "external_games", `fields game,uid; where external_game_source = 1 & uid = (${uids}); limit 50;`);
      if (ext === null) ext = await igdb(token, "external_games", `fields game,uid; where category = 1 & uid = (${uids}); limit 50;`);
    }
    const gids = [...new Set((ext ?? []).map((e) => Number(e.game)))];
    // deno-lint-ignore no-explicit-any
    const rows: any[] = token && gids.length ? (await igdb(token, "games", `fields id,name,genres.name,themes.name,keywords.name,player_perspectives.name,game_modes.name; where id = (${gids.join(",")}); limit 50;`) ?? []) : [];
    for (const id of ids) {
      const e = (ext ?? []).find((x) => String(x.uid) === String(id));
      const ig = e ? rows.find((r) => Number(r.id) === Number(e.game)) : null;
      out[String(id)] = { igdb_name: ig?.name ?? null, igdb: ig ? igdbSlugs(ig) : null, steamspy: await steamspy(id) };
      await sleep(1100);
    }
    return json({ preview: out });
  }

  const { data: cfg } = await supabase.from("config").select("value").eq("key", "last_genre_enrich").maybeSingle();
  if (cfg && Date.now() - Date.parse(cfg.value) < 45 * 1000) return json({ skipped: "ran less than 45 seconds ago" });
  await supabase.from("config").upsert({ key: "last_genre_enrich", value: new Date().toISOString(), description: "set by enrich-genres edge function" }, { onConflict: "key" });

  const { data: targets, error } = await supabase.rpc("genre_enrich_targets", { p_limit: limit });
  if (error) return json({ error: error.message }, 500);
  // deno-lint-ignore no-explicit-any
  const games = (targets ?? []) as any[];
  if (!games.length) return json({ processed: 0 });

  // 1) Steam id from CheapShark for deal-only rows (read-only use).
  const steamOf = new Map<string, number>();
  for (const g of games) {
    if (g.steam_app_id) { steamOf.set(g.id, Number(g.steam_app_id)); continue; }
    if (g.cheapshark_game_id) {
      try {
        const r = await fetch(`https://www.cheapshark.com/api/1.0/games?id=${g.cheapshark_game_id}`, { headers: UA });
        if (r.ok) { const b = await r.json(); const s = Number(b?.info?.steamAppID); if (s > 0) steamOf.set(g.id, s); }
      } catch (_) { /* */ }
      await sleep(300);
    }
  }

  // 2) IGDB: by igdb_id, else by Steam id via external_games.
  const igdbOf = new Map<string, number>();
  for (const g of games) if (g.igdb_id) igdbOf.set(g.id, Number(g.igdb_id));
  const token = await igdbToken(supabase);
  let igdbErrors = 0;

  // 1b) No store link at all (editions, bundles): look up the base title.
  // Exact name matches only, so a bundle of two games finds nothing.
  const byBase = new Set<string>();
  for (const g of games) {
    if (steamOf.has(g.id) || igdbOf.has(g.id)) continue;
    const base = baseTitle(String(g.title ?? ""));
    if (base.length < 3) continue;
    try {
      const r = await fetch(`https://www.cheapshark.com/api/1.0/games?title=${encodeURIComponent(base)}&exact=1&limit=5`, { headers: UA });
      if (r.ok) {
        // deno-lint-ignore no-explicit-any
        const hit = ((await r.json()) ?? [] as any[]).find((x: any) => normName(String(x.external ?? "")) === normName(base) && Number(x.steamAppID) > 0);
        if (hit) { steamOf.set(g.id, Number(hit.steamAppID)); byBase.add(g.id); }
      }
    } catch (_) { /* */ }
    await sleep(300);
    if (token) {
      const rows = await igdb(token, "games", `fields id,name,total_rating_count; where name ~ "${base.replace(/"/g, "")}" & game_type = (0,8,9) & version_parent = null; limit 5;`);
      // deno-lint-ignore no-explicit-any
      const same = (rows ?? []).filter((x: any) => normName(String(x.name ?? "")) === normName(base))
        // deno-lint-ignore no-explicit-any
        .sort((a: any, b: any) => Number(b.total_rating_count ?? 0) - Number(a.total_rating_count ?? 0));
      if (same.length && same.length <= 3) { igdbOf.set(g.id, Number(same[0].id)); byBase.add(g.id); }
      await sleep(300);
    }
  }
  if (token) {
    const needExt = games.filter((g) => !igdbOf.has(g.id) && steamOf.has(g.id));
    if (needExt.length) {
      const uids = needExt.map((g) => `"${steamOf.get(g.id)}"`).join(",");
      let ext = await igdb(token, "external_games", `fields game,uid; where external_game_source = 1 & uid = (${uids}); limit 500;`);
      if (ext === null) ext = await igdb(token, "external_games", `fields game,uid; where category = 1 & uid = (${uids}); limit 500;`);
      if (ext === null) igdbErrors++;
      for (const e of ext ?? []) {
        for (const g of needExt) if (String(steamOf.get(g.id)) === String(e.uid) && !igdbOf.has(g.id)) igdbOf.set(g.id, Number(e.game));
      }
    }
  }
  // deno-lint-ignore no-explicit-any
  const igdbGames = new Map<number, any>();
  const ids = [...new Set(igdbOf.values())];
  if (token && ids.length) {
    const rows = await igdb(token, "games", `fields id,genres.name,themes.name,keywords.name,player_perspectives.name,game_modes.name; where id = (${ids.join(",")}); limit 500;`);
    if (rows === null) igdbErrors++;
    for (const r of rows ?? []) igdbGames.set(Number(r.id), r);
  }

  // 3) SteamSpy, ~1 request a second.
  const tagRows: { game_id: string; slug: string; source: string; weight: number | null }[] = [];
  const syncRows: { game_id: string; checked_at: string; sources: string[]; note: string | null }[] = [];
  let steamspyErrors = 0;
  for (const g of games) {
    const sources: string[] = [];
    const igId = igdbOf.get(g.id);
    if (igId && igdbGames.has(igId)) {
      for (const s of igdbSlugs(igdbGames.get(igId))) tagRows.push({ game_id: g.id, slug: s, source: "igdb", weight: null });
      sources.push("igdb");
    }
    const sid = steamOf.get(g.id);
    if (sid) {
      const ss = await steamspy(sid);
      if (ss === null) steamspyErrors++;
      else {
        for (const t of ss) tagRows.push({ game_id: g.id, slug: t.slug, source: "steamspy", weight: t.weight });
        sources.push("steamspy");
      }
      await sleep(1100);
    }
    syncRows.push({ game_id: g.id, checked_at: new Date().toISOString(), sources, note: sources.length ? (byBase.has(g.id) ? "base title" : null) : "no source" });
  }

  // Replace this batch's tags, then record the sync.
  const batchIds = games.map((g) => g.id);
  const { error: delErr } = await supabase.from("game_genre_tags").delete().in("game_id", batchIds).in("source", ["igdb", "steamspy"]);
  if (delErr) return json({ error: delErr.message }, 500);
  if (tagRows.length) {
    const { error: insErr } = await supabase.from("game_genre_tags").upsert(tagRows, { onConflict: "game_id,slug,source" });
    if (insErr) return json({ error: insErr.message }, 500);
  }
  await supabase.from("game_genre_sync").upsert(syncRows, { onConflict: "game_id" });

  return json({ processed: games.length, tags: tagRows.length, withSteam: steamOf.size, withIgdb: igdbGames.size, steamspyErrors, igdbErrors, noSource: syncRows.filter((s) => !s.sources.length).length });
});
