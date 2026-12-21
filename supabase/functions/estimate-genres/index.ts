// estimate-genres v1 (2026-12-21) — best guess for games that have no real
// genre data yet (just announced, demos, packs). Order: IGDB listing of the
// game itself, its base game (DLC/demo), its series on IGDB, games of the same
// series already in our catalog, then keywords in its description. Writes only
// game_genre_tags source 'estimated' + game_genre_estimates; estimated tags are
// ignored as soon as a game has any real genre data (DB derive function).
// Free sources only (IGDB with the existing keys); no LLM, no paid API.
import { createClient } from "npm:@supabase/supabase-js@2";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
}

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


const DESC_RULES: [RegExp, string][] = [
  [/souls-?like/, "souls-like"], [/open[- ]world/, "open-world"], [/\bsandbox\b/, "sandbox"],
  [/metroidvania/, "metroidvania"], [/roguelike/, "roguelike"], [/roguelite/, "roguelite"],
  [/first[- ]person shooter|\bfps\b/, "fps"], [/third[- ]person shooter/, "third-person-shooter"],
  [/battle royale/, "battle-royale"], [/survival[- ]horror/, "survival-horror"], [/\bhorror\b/, "horror"],
  [/\bsurvival\b/, "survival"], [/\bracing\b/, "racing"], [/fighting game|\bfighter\b/, "fighting"],
  [/platformer/, "platformer"], [/\bpuzzle/, "puzzle"], [/turn[- ]based strategy/, "turn-based-strategy"],
  [/real[- ]time strategy|\brts\b/, "rts"], [/\bstrategy\b/, "strategy"], [/city[- ]build/, "city-builder"],
  [/deck[- ]?build/, "deckbuilder"], [/visual novel/, "visual-novel"], [/point[- ]and[- ]click/, "point-and-click"],
  [/action rpg|action role[- ]playing/, "action-rpg"], [/\bjrpg\b/, "jrpg"], [/\brpg\b|role[- ]playing/, "role-playing-games-rpg"],
  [/\bstealth\b/, "stealth"], [/hack[- ]and[- ]slash/, "hack-and-slash"], [/tower defen[cs]e/, "tower-defense"],
  [/farming/, "farming-sim"], [/life sim/, "life-sim"], [/\bsimulat/, "simulation"], [/\bshooter\b/, "shooter"],
  [/\badventure\b/, "adventure"], [/\baction\b/, "action"],
];
function descSlugs(text: string): string[] {
  const t = text.toLowerCase();
  return [...new Set(DESC_RULES.filter(([re]) => re.test(t)).map(([, s]) => s))];
}

const EDITION_RE = /\s*[-:\u2013\u2014]?\s*\b(digital deluxe|super deluxe|deluxe|gold|ultimate|complete|definitive|premium|special|legendary|game of the year|goty|anniversary|standard|elite|palace|galactic|voidfarer|digital extras|digital|originals|enhanced)\b.*$/i;
const PACK_RE = /\s*[-:\u2013\u2014]?\s*\b(demo|franchise pack|franchise bundle|series bundle|complete bundle|bundle|collection|anthology|upgrade pack|\d+[- ]pack|pack)\b.*$/i;
function normName(t: string): string {
  return t.toLowerCase().replace(/['\u2019\u2122\u00ae]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function cleanTitle(t: string): string {
  return t.replace(/\((epic|ubisoft|steam)\)/ig, "").replace(/[\u2122\u00ae]/g, "")
    .replace(EDITION_RE, "").replace(PACK_RE, "").replace(/\s+/g, " ").trim();
}
function similar(a: string, b: string): boolean {
  const A = new Set(normName(a).split(" ")), B = new Set(normName(b).split(" "));
  if (!A.size || !B.size) return false;
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter) >= 0.8;
}
// "Watch Dogs Legion and Far Cry 6 Bundle" -> ["Watch Dogs Legion and Far Cry 6", "Watch Dogs Legion"]
function candidates(title: string): string[] {
  const c = cleanTitle(title);
  const out = [c];
  if (/ - /.test(c)) out.push(c.split(" - ")[0]);
  if (/ and /i.test(c)) out.push(c.split(/ and /i)[0]);
  return [...new Set(out.map((x) => x.trim()).filter((x) => x.length >= 3))];
}
function seriesStem(title: string): string | null {
  const c = cleanTitle(title);
  const m = c.match(/^([^:]{4,}):/);
  return m ? m[1].trim() : null;
}

// deno-lint-ignore no-explicit-any
function share(lists: string[][], min = 0.5): string[] {
  const n = lists.length; if (!n) return [];
  const cnt = new Map<string, number>();
  for (const l of lists) for (const s of new Set(l)) cnt.set(s, (cnt.get(s) ?? 0) + 1);
  return [...cnt].filter(([, c]) => c / n >= min).map(([s]) => s);
}

const IGDB_FIELDS = "id,name,summary,parent_game,collections.name,franchises.name,genres.name,themes.name,keywords.name,player_perspectives.name,game_modes.name";

Deno.serve(async (req: Request) => {
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* */ }
  const limit = Math.max(1, Math.min(Number(body?.limit ?? 30), 60));
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: cfg } = await supabase.from("config").select("value").eq("key", "last_genre_estimate").maybeSingle();
  if (cfg && Date.now() - Date.parse(cfg.value) < 45 * 1000) return json({ skipped: "ran less than 45 seconds ago" });
  await supabase.from("config").upsert({ key: "last_genre_estimate", value: new Date().toISOString(), description: "set by estimate-genres edge function" }, { onConflict: "key" });

  const { data: targets, error } = await supabase.rpc("genre_estimate_targets", { p_limit: limit });
  if (error) return json({ error: error.message }, 500);
  // deno-lint-ignore no-explicit-any
  const games = (targets ?? []) as any[];
  if (!games.length) return json({ processed: 0 });
  const token = await igdbToken(supabase);

  const methods: Record<string, number> = {};
  const results: { title: string; method: string; basis: string | null; slugs: string[] }[] = [];
  for (const g of games) {
    let slugs: string[] = [];
    let method = "none";
    let basis: string | null = null;
    let summary = "";

    // a) IGDB: the game itself, its base game, or its series.
    if (token) {
      for (const cand of candidates(String(g.title))) {
        // deno-lint-ignore no-explicit-any
        let hit: any = null;
        if (g.igdb_id && cand === candidates(String(g.title))[0]) {
          const r = await igdb(token, "games", `fields ${IGDB_FIELDS}; where id = ${Number(g.igdb_id)};`);
          hit = r?.[0] ?? null;
        }
        if (!hit) {
          const rows = await igdb(token, "games", `search "${cand.replace(/"/g, "")}"; fields ${IGDB_FIELDS}; limit 10;`);
          // deno-lint-ignore no-explicit-any
          hit = (rows ?? []).find((x: any) => normName(String(x.name ?? "")) === normName(cand))
            // deno-lint-ignore no-explicit-any
            ?? (rows ?? []).find((x: any) => similar(String(x.name ?? ""), cand)) ?? null;
        }
        await sleep(300);
        if (!hit) continue;
        summary = String(hit.summary ?? "");
        const own = igdbSlugs(hit);
        if (own.length) { slugs = own; method = "igdb_listing"; basis = String(hit.name); break; }
        if (hit.parent_game) {
          const p = await igdb(token, "games", `fields ${IGDB_FIELDS}; where id = ${Number(hit.parent_game)};`);
          await sleep(300);
          const ps = p?.[0] ? igdbSlugs(p[0]) : [];
          if (ps.length) { slugs = ps; method = "base_game"; basis = String(p![0].name); break; }
        }
        // deno-lint-ignore no-explicit-any
        const cols = (hit.collections ?? []).map((x: any) => Number(x.id)).filter(Boolean);
        // deno-lint-ignore no-explicit-any
        const frs = (hit.franchises ?? []).map((x: any) => Number(x.id)).filter(Boolean);
        if (cols.length || frs.length) {
          const where = [cols.length ? `collections = (${cols.join(",")})` : "", frs.length ? `franchises = (${frs.join(",")})` : ""].filter(Boolean).join(" | ");
          const sib = await igdb(token, "games", `fields ${IGDB_FIELDS}; where (${where}) & genres != null & id != ${Number(hit.id)}; sort total_rating_count desc; limit 30;`);
          await sleep(300);
          const lists = (sib ?? []).map(igdbSlugs).filter((l: string[]) => l.length);
          if (lists.length >= 2) {
            const s = share(lists);
            if (s.length) {
              slugs = s; method = "series";
              // deno-lint-ignore no-explicit-any
              basis = String((hit.collections?.[0]?.name ?? hit.franchises?.[0]?.name) ?? "");
              break;
            }
          }
        }
      }
    }

    // b) Same series already in our catalog.
    if (!slugs.length) {
      const keys = [...candidates(String(g.title)), seriesStem(String(g.title))].filter(Boolean) as string[];
      for (const k of keys) {
        const { data: prof } = await supabase.rpc("genre_series_profile", { p_key: normName(k) });
        // deno-lint-ignore no-explicit-any
        const rows = (prof ?? []) as any[];
        if (rows.length) {
          const s = rows.filter((r) => Number(r.share) >= 0.5).map((r) => String(r.slug));
          if (s.length) { slugs = s; method = "catalog_series"; basis = k; break; }
        }
      }
    }

    // c) Words in its description (ours, else IGDB's summary).
    if (!slugs.length) {
      const d = descSlugs(`${g.description ?? ""} ${summary}`);
      if (d.length) { slugs = d; method = "description"; basis = null; }
    }

    await supabase.from("game_genre_tags").delete().eq("game_id", g.id).eq("source", "estimated");
    if (slugs.length) {
      const { error: e2 } = await supabase.from("game_genre_tags").upsert(
        slugs.map((s) => ({ game_id: g.id, slug: s, source: "estimated", weight: 0.5 })),
        { onConflict: "game_id,slug,source" },
      );
      if (e2) return json({ error: e2.message }, 500);
    }
    await supabase.from("game_genre_estimates").upsert(
      { game_id: g.id, method, basis, estimated_at: new Date().toISOString() }, { onConflict: "game_id" });
    methods[method] = (methods[method] ?? 0) + 1;
    results.push({ title: String(g.title), method, basis, slugs });
  }
  return json({ processed: games.length, methods, results });
});
