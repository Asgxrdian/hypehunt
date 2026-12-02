// enrich-prices v6 — multi-region price pass with edition-tolerant
// matching: exact normalized title first; otherwise, when exactly ONE
// candidate CONTAINS our title ("Crimson Desert Enhanced: Charting the
// Unknown" ⊇ "Crimson Desert: Charting the Unknown"), accept it — a
// unique superset match, never a guess between rivals.
// v5: optional body {"region":"CA"} warms that ONE region right now
// (newest ~120 games), so prices appear as soon as a user saves a new
// country. No body = the usual cron pass (US + all users' regions).
// v6: games ingested via IGDB (rawg_id null, igdb_id set) are priced too.
import { createClient } from "npm:@supabase/supabase-js@2";

const CS = "https://www.cheapshark.com/api/1.0";
const UA = { "User-Agent": "HyperHunt/0.5 (price enrichment)" };

const PROVIDER_BACKED = "rawg_id.not.is.null,igdb_id.not.is.null";

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function normTitle(t: string): string {
  return t.toLowerCase().replace(/[™®©]/g, "").replace(/[:–—-]/g, " ").replace(/\s+/g, " ").trim();
}

// deno-lint-ignore no-explicit-any
function pickMatch(candidates: any[], title: string, nameOf: (x: any) => string): any | null {
  const want = normTitle(title);
  const exact = candidates.find((x) => normTitle(nameOf(x)) === want);
  if (exact) return exact;
  const supersets = candidates.filter((x) => normTitle(nameOf(x)).includes(want));
  return supersets.length === 1 ? supersets[0] : null;
}

// deno-lint-ignore no-explicit-any
async function steamSearch(title: string, cc: string): Promise<any | null> {
  try {
    const r = await fetch(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=${cc}&l=en`,
      { headers: UA },
    );
    if (!r.ok) return null;
    const body = await r.json();
    // deno-lint-ignore no-explicit-any
    return pickMatch((body?.items ?? []) as any[], title, (x) => String(x?.name ?? ""));
  } catch (_) {
    return null;
  }
}

// deno-lint-ignore no-explicit-any
async function priceUS(supabase: any, t: any): Promise<boolean> {
  try {
    let price: number | null = null;
    let appId: number | null = t.steam_app_id ?? null;
    if (appId) {
      const r = await fetch(`${CS}/games?steamAppID=${appId}`, { headers: UA });
      if (r.ok) {
        const hit = ((await r.json()) ?? [])[0];
        if (hit?.cheapest != null) price = Number(hit.cheapest);
      }
    }
    if (price == null) {
      const r = await fetch(`${CS}/games?title=${encodeURIComponent(t.title)}&limit=10`, { headers: UA });
      if (r.ok) {
        // deno-lint-ignore no-explicit-any
        const hit = pickMatch(((await r.json()) ?? []) as any[], t.title, (x) => String(x.external ?? ""));
        if (hit?.cheapest != null) {
          price = Number(hit.cheapest);
          if (!appId && Number(hit.steamAppID) > 0) appId = Number(hit.steamAppID);
        }
      }
    }
    if (price == null) {
      const hit = await steamSearch(t.title, "US");
      if (hit) {
        if (!appId && Number(hit.id) > 0) appId = Number(hit.id);
        if (hit.price?.final != null) price = Number(hit.price.final) / 100;
        else if (hit.price == null && hit.unpurchaseable !== true) price = 0;
      }
    }
    // deno-lint-ignore no-explicit-any
    const patch: any = { best_price_checked_at: new Date().toISOString() };
    if (price != null && !Number.isNaN(price)) patch.best_price = price;
    if (appId && !t.steam_app_id) patch.steam_app_id = appId;
    if (appId) {
      const links = Array.isArray(t.store_links) ? [...t.store_links] : [];
      // deno-lint-ignore no-explicit-any
      if (!links.some((l: any) => Number(l?.store_id) === 1)) {
        links.push({ store_id: 1, url: `https://store.steampowered.com/app/${appId}` });
        patch.store_links = links;
      }
      if (!(t.platforms?.length)) patch.platforms = ["pc"];
    }
    await supabase.from("games").update(patch).eq("id", t.id);
    if (price != null && !Number.isNaN(price)) {
      await supabase.from("game_prices").upsert({
        game_id: t.id, region: "US", currency: "USD",
        amount: price, checked_at: new Date().toISOString(),
      }, { onConflict: "game_id,region" });
      return true;
    }
    return false;
  } catch (_) { return false; }
}

// deno-lint-ignore no-explicit-any
async function priceRegion(supabase: any, t: any, region: string): Promise<boolean> {
  const hit = await steamSearch(t.title, region);
  if (!hit) return false;
  let amount: number | null = null;
  let currency = "USD";
  if (hit.price?.final != null) {
    amount = Number(hit.price.final) / 100;
    currency = String(hit.price.currency ?? "USD");
  } else if (hit.price == null && hit.unpurchaseable !== true) {
    amount = 0;
  }
  if (amount == null || Number.isNaN(amount)) return false;
  await supabase.from("game_prices").upsert({
    game_id: t.id, region, currency,
    amount, checked_at: new Date().toISOString(),
  }, { onConflict: "game_id,region" });
  return true;
}

// deno-lint-ignore no-explicit-any
async function warmRegion(supabase: any, region: string, cutoff: string, limit: number) {
  const { data: have } = await supabase
    .from("game_prices").select("game_id")
    .eq("region", region).gt("checked_at", cutoff);
  const haveSet = new Set((have ?? []).map((x: { game_id: string }) => x.game_id));
  const { data: candidates } = await supabase
    .from("games")
    .select("id, title")
    .or(PROVIDER_BACKED)
    .order("release_date", { ascending: false, nullsFirst: false })
    .limit(250);
  const targets = (candidates ?? []).filter((c: { id: string }) => !haveSet.has(c.id)).slice(0, limit);
  let priced = 0;
  for (let i = 0; i < targets.length; i += 8) {
    const rs = await Promise.all(
      targets.slice(i, i + 8).map((t: { id: string; title: string }) => priceRegion(supabase, t, region)),
    );
    priced += rs.filter(Boolean).length;
  }
  return { checked: targets.length, priced };
}

Deno.serve(async (req: Request) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const report: Record<string, unknown> = {};

  // ---- on-demand single-region warm (fired when a user saves a new country) ----
  let askedRegion = "";
  try {
    const body = await req.json();
    askedRegion = String(body?.region ?? "").trim().toUpperCase();
  } catch (_) { /* no body = cron pass */ }
  if (/^[A-Z]{2}$/.test(askedRegion)) {
    if (askedRegion === "US") {
      // US is CheapShark territory and always warm via cron; nothing special needed.
      return json({ US: { note: "US kept warm by the scheduled pass" } });
    }
    report[askedRegion] = await warmRegion(supabase, askedRegion, cutoff, 120);
    return json(report);
  }

  // ---- scheduled pass: US + every region users actually have ----
  const { data: usTargets } = await supabase
    .from("games")
    .select("id, title, steam_app_id, platforms, store_links")
    .or(PROVIDER_BACKED)
    .is("best_price", null)
    .or(`best_price_checked_at.is.null,best_price_checked_at.lt.${cutoff}`)
    .order("best_price_checked_at", { ascending: true, nullsFirst: true })
    .limit(80);
  let usPriced = 0;
  for (let i = 0; i < (usTargets ?? []).length; i += 6) {
    const rs = await Promise.all(usTargets!.slice(i, i + 6).map((t) => priceUS(supabase, t)));
    usPriced += rs.filter(Boolean).length;
  }
  report.us = { checked: usTargets?.length ?? 0, priced: usPriced };

  const { data: regRows } = await supabase
    .from("user_preferences").select("region");
  const regions = [...new Set((regRows ?? [])
    .map((r) => String(r.region ?? "US").toUpperCase())
    .filter((r) => r && r !== "US"))].slice(0, 6);

  for (const region of regions) {
    report[region] = await warmRegion(supabase, region, cutoff, 60);
  }

  return json(report);
});
