// search-games v4 — find any game by title: our catalog → RAWG → IGDB
// fallback (RAWG misses some majors, e.g. GTA VI). v3 fix: IGDB deprecated
// `category`/`status` in favor of `game_type`/`game_status` — the old field
// silently matches nothing (200 + empty array). Adult titles filtered
// everywhere.
// v4 (2026-12-20): STANDING RULE — every listed game has a picture. Games
// with no cover are left out of results (they stay in the catalog and
// show up again by themselves once they get a picture).
import { createClient } from "npm:@supabase/supabase-js@2";
import { BLOCKED_TITLE } from "../_shared/adult.ts";

const RAWG = "https://api.rawg.io/api";
const UA = { "User-Agent": "HyperHunt/0.7 (search)" };

const PLATFORM_MAP: Record<string, string> = {
  pc: "pc", playstation: "playstation", xbox: "xbox",
  nintendo: "nintendo-switch", ios: "mobile", android: "mobile",
};
const TAG_GENRES = new Set([
  "horror", "open-world", "survival", "roguelike", "metroidvania",
  "souls-like", "jrpg", "battle-royale", "story-rich", "sandbox",
]);
const BLOCKED_TAGS = new Set([
  "nsfw", "sexual-content", "hentai", "porn", "pornographic", "erotic",
  "adult", "nudity", "eroge",
]);
// Shared list (now includes `taboo`) — see ../_shared/adult.ts.

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
}

// deno-lint-ignore no-explicit-any
function isAdult(r: any): boolean {
  if (r.esrb_rating?.slug === "adults-only") return true;
  if (BLOCKED_TITLE.test(String(r.name ?? ""))) return true;
  for (const t of r.tags ?? []) {
    if (BLOCKED_TAGS.has(String(t?.slug ?? "").toLowerCase())) return true;
  }
  return false;
}

// deno-lint-ignore no-explicit-any
function mapRawg(r: any) {
  const genres = (r.genres ?? []).map((g: { slug: string }) => g.slug);
  for (const t of r.tags ?? []) {
    const slug = String(t?.slug ?? "").toLowerCase();
    if (TAG_GENRES.has(slug) && !genres.includes(slug)) genres.push(slug);
  }
  const platforms = [...new Set(
    (r.parent_platforms ?? [])
      .map((pp: { platform?: { slug?: string } }) => PLATFORM_MAP[pp.platform?.slug ?? ""])
      .filter(Boolean),
  )];
  return {
    title: r.name, slug: r.slug ?? String(r.id),
    release_date: r.released ?? null, cover_url: r.background_image ?? null,
    genres, platforms, metacritic: r.metacritic ?? null,
    rawg_id: r.id, metadata_refreshed_at: new Date().toISOString(),
  };
}

// ---------- IGDB ----------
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
async function igdbSearch(supabase: any, q: string): Promise<any[]> {
  const token = await igdbToken(supabase);
  if (!token) return [];
  try {
    const r = await fetch("https://api.igdb.com/v4/games", {
      method: "POST",
      headers: {
        "Client-ID": Deno.env.get("IGDB_CLIENT_ID")!,
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json",
      },
      // game_type: 0=main, 8=remake, 9=remaster (category is deprecated and matches nothing)
      body: `search "${q.replace(/"/g, "")}"; fields id,name,first_release_date,game_status,genres.name,themes.name,platforms.abbreviation,cover.image_id,game_type; where game_type = (0,8,9) & version_parent = null; limit 10;`,
    });
    if (!r.ok) return [];
    return await r.json();
  } catch (_) { return []; }
}

// deno-lint-ignore no-explicit-any
function mapIgdb(g: any) {
  if (BLOCKED_TITLE.test(String(g.name ?? ""))) return null;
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
  const flags: string[] = [];
  const st = typeof g.game_status === "number" ? g.game_status
    : (typeof g.game_status?.id === "number" ? g.game_status.id : null);
  if (st !== null && IGDB_STATUS_FLAG[st]) flags.push(IGDB_STATUS_FLAG[st]);
  const release = g.first_release_date
    ? new Date(Number(g.first_release_date) * 1000).toISOString().slice(0, 10)
    : null;
  return {
    title: String(g.name),
    slug: `${String(g.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}-igdb${g.id}`,
    release_date: release,
    cover_url: g.cover?.image_id
      ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg`
      : null,
    genres: [...genres],
    platforms,
    flags,
    igdb_id: Number(g.id),
    metadata_refreshed_at: new Date().toISOString(),
  };
}

const COLS =
  "id, title, cover_url, release_date, genres, platforms, metacritic, best_price, flags";

Deno.serve(async (req: Request) => {
  let q = "";
  try {
    const body = await req.json();
    q = String(body?.q ?? "").trim();
  } catch (_) { /* */ }
  if (q.length < 2) return json({ results: [] });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const safe = q.replace(/[%_,]/g, " ");
  const { data: local } = await supabase
    .from("games").select(COLS)
    .ilike("title", `%${safe}%`)
    .order("release_date", { ascending: false, nullsFirst: false })
    .limit(20);

  const results = [...(local ?? [])];
  const seen = new Set(results.map((g) => g.title.toLowerCase()));

  const key = Deno.env.get("RAWG_API_KEY");
  if (key) {
    try {
      const res = await fetch(
        `${RAWG}/games?key=${key}&search=${encodeURIComponent(q)}&page_size=10`,
        { headers: UA },
      );
      if (res.ok) {
        const body = await res.json();
        // deno-lint-ignore no-explicit-any
        const clean = (body.results ?? []).filter((r: any) => r.id && r.name && !isAdult(r));
        if (clean.length) {
          const { data: upserted } = await supabase
            .from("games")
            .upsert(clean.map(mapRawg), { onConflict: "rawg_id", ignoreDuplicates: false })
            .select(COLS);
          for (const g of upserted ?? []) {
            if (!seen.has(g.title.toLowerCase())) {
              seen.add(g.title.toLowerCase());
              results.push(g);
            }
          }
        }
      }
    } catch (_) { /* local still serves */ }
  }

  // IGDB fallback: catches majors RAWG lacks (verified gap: GTA VI).
  const igdbHits = await igdbSearch(supabase, q);
  const igdbRows = igdbHits
    .map(mapIgdb)
    .filter((r) => r && !seen.has(r.title.toLowerCase()));
  if (igdbRows.length) {
    for (const row of igdbRows) {
      // match an existing row by exact title first (merge, don't dupe)
      const { data: existing } = await supabase
        .from("games").select("id").ilike("title", row!.title).limit(1);
      if (existing?.length) {
        await supabase.from("games")
          .update({ igdb_id: row!.igdb_id }).eq("id", existing[0].id);
        continue;
      }
      const { data: ins, error: insErr } = await supabase.from("games")
        .insert(row!).select(COLS).maybeSingle();
      if (insErr) console.error("igdb insert failed", row!.slug, insErr.message);
      if (ins && !seen.has(ins.title.toLowerCase())) {
        seen.add(ins.title.toLowerCase());
        results.push(ins);
      }
    }
  }

  // v4: every listed game has a picture.
  const withPicture = results.filter((g) => g && String(g.cover_url ?? "").trim() !== "");
  return json({ results: withPicture.slice(0, 25) });
});
