// refresh-catalog — pulls recent + upcoming releases from RAWG into public.games.
// Secrets: RAWG_API_KEY (Supabase Edge secret). Runs on cron + on demand.
// Budget mode (Bible §6): a handful of list calls per run, self-throttled.
// Content policy: adult/NSFW titles are excluded at ingestion — they never
// enter the canonical catalog (premium feel + app store compliance).
import { createClient } from "npm:@supabase/supabase-js@2";
import { BLOCKED_TITLE } from "../_shared/adult.ts";

const RAWG = "https://api.rawg.io/api";

const PLATFORM_MAP: Record<string, string> = {
  pc: "pc",
  playstation: "playstation",
  xbox: "xbox",
  nintendo: "nintendo-switch",
  ios: "mobile",
  android: "mobile",
};

// Tag/rating blocklist: if any of these appear, the game is skipped.
const BLOCKED_TAGS = new Set([
  "nsfw", "sexual-content", "hentai", "porn", "pornographic", "erotic",
  "adult", "nudity", "eroge",
]);

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Shared list (now includes `taboo`) — see ../_shared/adult.ts.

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
function mapGame(r: any) {
  const genres = (r.genres ?? []).map((g: { slug: string }) => g.slug);
  const platforms = [
    ...new Set(
      (r.parent_platforms ?? [])
        .map((pp: { platform?: { slug?: string } }) =>
          PLATFORM_MAP[pp.platform?.slug ?? ""]
        )
        .filter(Boolean),
    ),
  ];
  const flags: string[] = [];
  // deno-lint-ignore no-explicit-any
  if ((r.tags ?? []).some((t: any) => t?.slug === "early-access")) {
    flags.push("early-access");
  }
  return {
    flags,
    title: r.name,
    slug: r.slug ?? String(r.id),
    release_date: r.released ?? null,
    cover_url: r.background_image ?? null,
    genres,
    platforms,
    metacritic: r.metacritic ?? null,
    rawg_id: r.id,
    metadata_refreshed_at: new Date().toISOString(),
  };
}


const CS = "https://www.cheapshark.com/api/1.0";
const CS_UA = { "User-Agent": "HyperHunt/0.2 (price enrichment)" };

// Background pass: verified current cheapest PC price per catalog game.
// Exact-title (or steam app id) matches ONLY — a wrong edition's price is
// worse than no price. Games with no verified price keep best_price null
// and the app shows nothing (honesty rule, Bible/handoff).
// deno-lint-ignore no-explicit-any
async function enrichPrices(supabase: any): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: targets } = await supabase
    .from("games")
    .select("id, title, steam_app_id")
    .not("rawg_id", "is", null)
    .contains("platforms", ["pc"])
    .or(`best_price_checked_at.is.null,best_price_checked_at.lt.${cutoff}`)
    .order("best_price_checked_at", { ascending: true, nullsFirst: true })
    .limit(100);

  for (const t of targets ?? []) {
    try {
      // deno-lint-ignore no-explicit-any
      let hit: any = null;
      if (t.steam_app_id) {
        const r = await fetch(`${CS}/games?steamAppID=${t.steam_app_id}`, { headers: CS_UA });
        if (r.ok) hit = ((await r.json()) ?? [])[0] ?? null;
      }
      if (!hit) {
        const r = await fetch(
          `${CS}/games?title=${encodeURIComponent(t.title)}&limit=5`,
          { headers: CS_UA },
        );
        if (r.ok) {
          // deno-lint-ignore no-explicit-any
          hit = (((await r.json()) ?? []) as any[]).find((x) =>
            String(x.external ?? "").toLowerCase() ===
              String(t.title).toLowerCase()
          ) ?? null;
        }
      }
      // deno-lint-ignore no-explicit-any
      const patch: any = { best_price_checked_at: new Date().toISOString() };
      if (hit && hit.cheapest != null && !Number.isNaN(Number(hit.cheapest))) {
        patch.best_price = Number(hit.cheapest);
        if (!t.steam_app_id && Number(hit.steamAppID) > 0) {
          patch.steam_app_id = Number(hit.steamAppID);
        }
      }
      await supabase.from("games").update(patch).eq("id", t.id);
    } catch (_) { /* one bad lookup never stops the pass */ }
  }
}

Deno.serve(async (_req: Request) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const key = Deno.env.get("RAWG_API_KEY");
  if (!key) return json({ error: "RAWG_API_KEY secret is not set" }, 500);

  // Self-throttle: a public trigger can't burn RAWG quota.
  const { data: cfg } = await supabase
    .from("config").select("value").eq("key", "last_catalog_refresh").maybeSingle();
  if (cfg && Date.now() - Date.parse(cfg.value) < 20 * 60 * 1000) {
    return json({ skipped: "refreshed less than 20 minutes ago" });
  }

  const day = (offsetDays: number) =>
    new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
  const past = day(-120), today = day(0), future = day(365);

  const urls: string[] = [];
  for (const page of [1, 2, 3]) {
    urls.push(`${RAWG}/games?key=${key}&dates=${past},${today}&ordering=-added&page_size=40&page=${page}`);
    urls.push(`${RAWG}/games?key=${key}&dates=${today},${future}&ordering=-added&page_size=40&page=${page}`);
  }

  // One focused page per genre real users actually picked — spend where tastes are.
  const { data: prefRows } = await supabase
    .from("user_preferences").select("favorite_genres");
  const wanted = [
    ...new Set((prefRows ?? []).flatMap((r) => r.favorite_genres ?? [])),
  ].slice(0, 12);
  for (const genre of wanted) {
    urls.push(`${RAWG}/games?key=${key}&genres=${genre}&dates=${past},${today}&ordering=-added&page_size=20`);
    urls.push(`${RAWG}/games?key=${key}&genres=${genre}&dates=${today},${future}&ordering=-added&page_size=20`);
  }

  let fetched = 0, upserted = 0, filtered = 0;
  const errors: string[] = [];
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "HyperHunt/0.2 (catalog refresh)" } });
      if (!res.ok) {
        const genre = url.includes("&genres=")
          ? ` (genre ${url.split("&genres=")[1].split("&")[0]})`
          : "";
        errors.push(`rawg ${res.status}${genre}`);
        continue;
      }
      const body = await res.json();
      // deno-lint-ignore no-explicit-any
      const candidates = (body.results ?? []).filter((r: any) => r.id && r.name);
      // deno-lint-ignore no-explicit-any
      const clean = candidates.filter((r: any) => !isAdult(r));
      filtered += candidates.length - clean.length;
      const rows = clean.map(mapGame);
      fetched += rows.length;
      if (rows.length) {
        const { error } = await supabase
          .from("games").upsert(rows, { onConflict: "rawg_id", ignoreDuplicates: false });
        if (error) errors.push(error.message);
        else upserted += rows.length;
      }
    } catch (e) {
      errors.push(String(e));
    }
  }

  await supabase.from("config").upsert({
    key: "last_catalog_refresh",
    value: new Date().toISOString(),
    description: "set by refresh-catalog edge function",
  }, { onConflict: "key" });

  // Price enrichment continues after this response returns.
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(enrichPrices(supabase));
  else await enrichPrices(supabase);

  return json({
    calls: urls.length,
    fetched,
    upserted,
    adultFiltered: filtered,
    genresTargeted: wanted,
    priceEnrichment: "background pass started (up to 100 games)",
    errors,
  });
});
