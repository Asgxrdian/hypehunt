// refresh-deals — seeds public.stores and pulls live deals from CheapShark
// into public.deals, matching or creating canonical rows in public.games.
// CheapShark is keyless; identity matching follows Bible §4 (steam app id
// first, then CheapShark game id, then exact-title fallback at lower
// confidence). Self-throttled like refresh-catalog.
// v-next (NOT yet deployed): adult titles filtered at THIS ingestion
// point too — this was the unguarded door "Taboo University Book Two"
// came through: blocked titles neither create a games row nor attach
// deal rows (so an already-ingested adult row stops getting fresh
// deals even before the founder-gated purge runs).
import { createClient } from "npm:@supabase/supabase-js@2";
import { isAdultTitle } from "../_shared/adult.ts";

const CS = "https://www.cheapshark.com/api/1.0";
const UA = { "User-Agent": "HyperHunt/0.2 (deal refresh)" };

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function slugify(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    || `game-${Date.now()}`;
}

Deno.serve(async (_req: Request) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: cfg } = await supabase
    .from("config").select("value").eq("key", "last_deals_refresh").maybeSingle();
  if (cfg && Date.now() - Date.parse(cfg.value) < 20 * 60 * 1000) {
    return json({ skipped: "refreshed less than 20 minutes ago" });
  }
  const now = new Date().toISOString();
  const errors: string[] = [];

  // ---- stores registry ----
  try {
    const res = await fetch(`${CS}/stores`, { headers: UA });
    // deno-lint-ignore no-explicit-any
    const stores: any[] = await res.json();
    const img = (p?: string) => (p ? `https://www.cheapshark.com${p}` : null);
    const rows = stores.map((s) => ({
      cheapshark_store_id: Number(s.storeID),
      name: s.storeName,
      is_active: Number(s.isActive) === 1,
      logo_url: img(s.images?.logo),
      banner_url: img(s.images?.banner),
      icon_url: img(s.images?.icon),
      fetched_at: now,
    }));
    const { error } = await supabase
      .from("stores").upsert(rows, { onConflict: "cheapshark_store_id" });
    if (error) errors.push(`stores: ${error.message}`);
  } catch (e) {
    errors.push(`stores: ${e}`);
  }

  const { data: storeRows } = await supabase
    .from("stores").select("id, cheapshark_store_id");
  const storeByCsId = new Map(
    (storeRows ?? []).map((s) => [Number(s.cheapshark_store_id), s.id]),
  );

  // ---- deals (two pages of the front feed) ----
  // deno-lint-ignore no-explicit-any
  const deals: any[] = [];
  for (const page of [0, 1]) {
    try {
      const res = await fetch(
        `${CS}/deals?pageSize=60&pageNumber=${page}&onSale=1`,
        { headers: UA },
      );
      if (!res.ok) { errors.push(`deals page ${page}: ${res.status}`); continue; }
      deals.push(...await res.json());
    } catch (e) {
      errors.push(`deals page ${page}: ${e}`);
    }
  }

  // ---- bulk game matching (Bible §4) ----
  const appIds = [...new Set(deals.map((d) => Number(d.steamAppID)).filter((n) => n > 0))];
  const csGameIds = [...new Set(deals.map((d) => Number(d.gameID)).filter((n) => n > 0))];
  const titles = [...new Set(deals.map((d) => String(d.title ?? "").trim()).filter(Boolean))];

  const byApp = new Map<number, string>();
  const byCsGame = new Map<number, string>();
  const byTitle = new Map<string, string>();

  if (appIds.length) {
    const { data } = await supabase.from("games")
      .select("id, steam_app_id").in("steam_app_id", appIds);
    for (const g of data ?? []) byApp.set(Number(g.steam_app_id), g.id);
  }
  if (csGameIds.length) {
    const { data } = await supabase.from("games")
      .select("id, cheapshark_game_id").in("cheapshark_game_id", csGameIds);
    for (const g of data ?? []) byCsGame.set(Number(g.cheapshark_game_id), g.id);
  }
  if (titles.length) {
    const { data } = await supabase.from("games").select("id, title").in("title", titles);
    for (const g of data ?? []) byTitle.set(String(g.title).toLowerCase(), g.id);
  }

  // Games CheapShark knows that we don't yet: create minimal canonical rows.
  const toCreate = new Map<number, { title: string; appId: number | null; thumb: string | null }>();
  for (const d of deals) {
    if (isAdultTitle(d.title)) continue; // Constitution: filtered at every ingestion point
    const csId = Number(d.gameID);
    const appId = Number(d.steamAppID) > 0 ? Number(d.steamAppID) : null;
    const known = (appId && byApp.has(appId)) || byCsGame.has(csId) ||
      byTitle.has(String(d.title ?? "").toLowerCase());
    if (!known && csId > 0 && !toCreate.has(csId)) {
      toCreate.set(csId, { title: String(d.title), appId, thumb: d.thumb ?? null });
    }
  }
  if (toCreate.size) {
    const rows = [...toCreate.entries()].map(([csId, g]) => ({
      title: g.title,
      slug: `${slugify(g.title)}-cs${csId}`,
      cover_url: g.thumb,
      genres: [],
      platforms: ["pc"],
      cheapshark_game_id: csId,
      steam_app_id: g.appId,
      match_confidence: 0.6,
      metadata_refreshed_at: now,
    }));
    const { data, error } = await supabase.from("games")
      .upsert(rows, { onConflict: "cheapshark_game_id" })
      .select("id, cheapshark_game_id");
    if (error) errors.push(`create games: ${error.message}`);
    for (const g of data ?? []) byCsGame.set(Number(g.cheapshark_game_id), g.id);
  }

  // ---- upsert deals ----
  const dealRows = [];
  for (const d of deals) {
    if (isAdultTitle(d.title)) continue; // no deal rows for blocked titles either
    const csId = Number(d.gameID);
    const appId = Number(d.steamAppID) > 0 ? Number(d.steamAppID) : null;
    const gameId = (appId && byApp.get(appId)) || byCsGame.get(csId) ||
      byTitle.get(String(d.title ?? "").toLowerCase());
    const storeId = storeByCsId.get(Number(d.storeID));
    if (!gameId || !storeId || !d.dealID) continue;
    dealRows.push({
      game_id: gameId,
      store_id: storeId,
      cheapshark_deal_id: String(d.dealID),
      price: Number(d.salePrice),
      retail_price: Number(d.normalPrice),
      discount_pct: Math.min(100, Math.max(0, Math.round(Number(d.savings) || 0))),
      deal_url: `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(d.dealID)}`,
      source: "cheapshark",
      fetched_at: now,
    });
  }
  let upserted = 0;
  if (dealRows.length) {
    const { error } = await supabase.from("deals")
      .upsert(dealRows, { onConflict: "cheapshark_deal_id" });
    if (error) errors.push(`deals upsert: ${error.message}`);
    else upserted = dealRows.length;
  }

  // Expire stale deals so the feed never shows dead prices.
  const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString();
  await supabase.from("deals").delete().lt("fetched_at", twoDaysAgo);

  await supabase.from("config").upsert({
    key: "last_deals_refresh",
    value: now,
    description: "set by refresh-deals edge function",
  }, { onConflict: "key" });

  return json({
    dealsSeen: deals.length,
    dealsUpserted: upserted,
    gamesCreated: toCreate.size,
    errors,
  });
});
