// enrich-prices v13 — multi-region price pass with edition-tolerant
// matching: exact normalized title first; otherwise, when exactly ONE
// candidate CONTAINS our title as WHOLE WORDS, accept it — a unique
// superset match, never a guess between rivals.
// v5: optional body {"region":"CA"} warms that ONE region right now.
// v6: games ingested via IGDB (rawg_id null, igdb_id set) are priced too.
// v7: STANDING RULE — if a game is on Steam, it has a picture: any Steam
// match backfills steam_app_id, cover art, the Steam link, and pc.
// v8: superset matching is word-boundary only ("Grand Theft Auto VI"
// must never match "...Auto VIce City..." — caught live).
// v9 (2026-12-20): "no price on Steam" is TBA, never $0 — a game is only
// stored as free when Steam's appdetails says is_free. A $0 that Steam
// confirms is NOT free is cleared back to TBA. The US pass rechecks
// every price older than 24h (oldest first), not only unpriced games.
// v10 (2026-12-20): STANDING RULE — a game that is out should never be
// TBA. The US pass now covers EVERY catalog game, including the ones the
// deals feed created (CheapShark id, no RAWG/IGDB id): those are priced
// from CheapShark's own game record (cheapest live store deal), get
// CheapShark's store art if they have no picture, and a missing release
// date is filled from Steam's store record. Optional body {"backfill":N}
// runs a bigger US pass once (max 150) for catch-up.
// v11: rate-limit safe. If CheapShark or Steam answers 429 (too many
// requests), the pass stops and the game is NOT marked as checked, so it
// is retried first next run instead of waiting a day as TBA.
// v12 (2026-12-21): CheapShark lookups for deals-feed games are batched
// (one request per 25 games via ?ids=) instead of one per game, and a
// CheapShark slowdown no longer stops the Steam release-date lookups.
// v13 (2026-12-21): CheapShark keeps refusing this server's requests
// ("too many requests"), so any game with a known Steam id now also gets
// its price straight from its Steam store page (one request that returns
// price, free flag and release date together).
// v14 (NOT yet deployed): CheapShark prices parsed strictly (../_shared/csprice.ts)
// — a missing/"0.00"/junk CheapShark price can no longer mint a bogus
// FREE or NaN-poison the resolver; free stays Steam-is_free-only.
import { createClient } from "npm:@supabase/supabase-js@2";
import { csCheapest, csPrice } from "../_shared/csprice.ts";

const CS = "https://www.cheapshark.com/api/1.0";
const UA = { "User-Agent": "HyperHunt/0.5 (price enrichment)" };

let throttled = false;      // CheapShark said "too many requests"
let steamThrottled = false; // Steam said "too many requests"
async function get(url: string): Promise<Response> {
  const r = await fetch(url, { headers: UA });
  if (r.status === 429) {
    if (url.includes("steampowered.com")) steamThrottled = true;
    else throttled = true;
  }
  return r;
}

type CsRecord = { price: number | null; appId: number | null; thumb: string | null };
const csCache = new Map<number, CsRecord>();

// deno-lint-ignore no-explicit-any
function csRecord(b: any): CsRecord {
  return {
    // Strict parse (same rule as cheapsharkGame): a missing/""/"0.00"
    // deal price must never become $0 FREE through the batch prefetch
    // either — this was the second copy of the Number('')===0 bug.
    price: csCheapest(b?.deals),
    appId: Number(b?.info?.steamAppID) > 0 ? Number(b.info.steamAppID) : null,
    thumb: b?.info?.thumb ? String(b.info.thumb) : null,
  };
}

// v12: one CheapShark request per 25 deals-feed games.
async function prefetchCheapshark(ids: number[]) {
  for (let i = 0; i < ids.length; i += 25) {
    if (throttled) return;
    const chunk = ids.slice(i, i + 25);
    try {
      const r = await get(`${CS}/games?ids=${chunk.join(",")}`);
      if (!r.ok) continue;
      const b = await r.json();
      for (const id of chunk) {
        const rec = b?.[String(id)];
        if (rec) csCache.set(id, csRecord(rec));
      }
    } catch (_) { /* per-game fallback handles it */ }
    await sleep(300);
  }
}
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

const PROVIDER_BACKED = "rawg_id.not.is.null,igdb_id.not.is.null";

const steamHeader = (appId: number) =>
  `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`;

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function normTitle(t: string): string {
  return t.toLowerCase().replace(/[™®©]/g, "").replace(/[:–—-]/g, " ").replace(/\s+/g, " ").trim();
}

// Superset acceptance is on WHOLE WORDS only.
function containsWords(hay: string, needle: string): boolean {
  return ` ${hay} `.includes(` ${needle} `);
}

// deno-lint-ignore no-explicit-any
function pickMatch(candidates: any[], title: string, nameOf: (x: any) => string): any | null {
  const want = normTitle(title);
  const exact = candidates.find((x) => normTitle(nameOf(x)) === want);
  if (exact) return exact;
  const supersets = candidates.filter((x) => containsWords(normTitle(nameOf(x)), want));
  return supersets.length === 1 ? supersets[0] : null;
}

// deno-lint-ignore no-explicit-any
async function steamSearch(title: string, cc: string): Promise<any | null> {
  try {
    const r = await get(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=${cc}&l=en`);
    if (!r.ok) return null;
    const body = await r.json();
    // deno-lint-ignore no-explicit-any
    return pickMatch((body?.items ?? []) as any[], title, (x) => String(x?.name ?? ""));
  } catch (_) {
    return null;
  }
}

type SteamDetails = { isFree: boolean; releaseDate: string | null; comingSoon: boolean; price: number | null };

// One Steam store record: free-to-play flag + release date. null = couldn't
// tell (network/unknown app) — never guess.
async function steamDetails(appId: number | null): Promise<SteamDetails | null> {
  if (!appId || appId <= 0) return null;
  try {
    const r = await get(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic,release_date,price_overview&cc=us&l=english`);
    if (!r.ok) return null;
    const b = await r.json();
    const e = b?.[String(appId)];
    if (!e?.success || !e?.data) return null;
    let releaseDate: string | null = null;
    const raw = String(e.data.release_date?.date ?? "").trim();
    if (raw) {
      const ms = Date.parse(raw);
      if (!Number.isNaN(ms)) {
        const d = new Date(ms);
        if (d.getUTCFullYear() > 1970) {
          // Date.parse reads "Dec 8, 2026" as local midnight; take the
          // calendar day as written.
          const y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
          releaseDate = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        }
      }
    }
    const po = e.data.price_overview;
    const cents = po && String(po.currency ?? "USD") === "USD" ? Number(po.final) : NaN;
    return {
      isFree: e.data.is_free === true,
      releaseDate,
      comingSoon: e.data.release_date?.coming_soon === true,
      price: Number.isFinite(cents) && cents >= 0 ? cents / 100 : null,
    };
  } catch (_) {
    return null;
  }
}

// CheapShark's own record for a game it created: cheapest live deal.
// deno-lint-ignore no-explicit-any
async function cheapsharkGame(csId: number): Promise<{ price: number | null; appId: number | null; thumb: string | null } | null> {
  const cached = csCache.get(csId);
  if (cached) return cached;
  if (throttled) return null;
  try {
    const r = await get(`${CS}/games?id=${csId}`);
    if (!r.ok) return null;
    const b = await r.json();
    return {
      // Strict parse: missing/""/"0.00"/junk prices never become $0
      // (Number("") is 0 — that is how paid games showed FREE).
      price: csCheapest(b?.deals),
      appId: Number(b?.info?.steamAppID) > 0 ? Number(b.info.steamAppID) : null,
      thumb: b?.info?.thumb ? String(b.info.thumb) : null,
    };
  } catch (_) {
    return null;
  }
}

// Backfill identity fields any time a Steam app id is learned.
// deno-lint-ignore no-explicit-any
function steamBackfill(t: any, appId: number | null, patch: any) {
  if (!appId || appId <= 0) return;
  if (!t.steam_app_id) patch.steam_app_id = appId;
  if (!t.cover_url && !patch.cover_url) patch.cover_url = steamHeader(appId);
  const links = Array.isArray(t.store_links) ? [...t.store_links] : [];
  // deno-lint-ignore no-explicit-any
  if (!links.some((l: any) => Number(l?.store_id) === 1)) {
    links.push({ store_id: 1, url: `https://store.steampowered.com/app/${appId}` });
    patch.store_links = links;
  }
  if (!(t.platforms?.length)) patch.platforms = ["pc"];
}

// deno-lint-ignore no-explicit-any
async function priceUS(supabase: any, t: any): Promise<boolean> {
  try {
    let price: number | null = null;
    let confirmedNotFree = false;
    let appId: number | null = t.steam_app_id ?? null;
    // deno-lint-ignore no-explicit-any
    const patch: any = { best_price_checked_at: new Date().toISOString() };

    // v10: games the deals feed created — CheapShark's own record first.
    if (t.cheapshark_game_id) {
      const cs = await cheapsharkGame(Number(t.cheapshark_game_id));
      if (cs) {
        if (cs.price != null) price = cs.price;
        if (!appId && cs.appId) appId = cs.appId;
        if (!t.cover_url && cs.thumb) patch.cover_url = cs.thumb;
      }
    }
    if (price == null && appId && !throttled) {
      const r = await get(`${CS}/games?steamAppID=${appId}`);
      if (r.ok) {
        const hit = ((await r.json()) ?? [])[0];
        // Strict: null/""/"0.00"/junk stays null so the Steam paths
        // below still run (a NaN here used to skip them all).
        price = csPrice(hit?.cheapest);
      }
    }
    if (price == null && !throttled) {
      const r = await get(`${CS}/games?title=${encodeURIComponent(t.title)}&limit=10`);
      if (r.ok) {
        // deno-lint-ignore no-explicit-any
        const hit = pickMatch(((await r.json()) ?? []) as any[], t.title, (x) => String(x.external ?? ""));
        if (hit) {
          price = csPrice(hit.cheapest);
          // The matched record's Steam id is worth learning even when
          // it has no live deal price — it unlocks the Steam-direct
          // price path right below in the same run.
          if (!appId && Number(hit.steamAppID) > 0) appId = Number(hit.steamAppID);
        }
      }
    }
    let details: SteamDetails | null | undefined = undefined;
    // v13: known Steam id -> price straight from its Steam store record.
    if (price == null && appId && !steamThrottled) {
      details = await steamDetails(appId);
      if (details?.price != null) price = details.price;
      else if (details?.isFree === true) price = 0;
      else if (details && details.isFree === false && !details.comingSoon && details.price == null) confirmedNotFree = true;
    }
    if (price == null && details === undefined && !steamThrottled) {
      const hit = await steamSearch(t.title, "US");
      if (hit) {
        if (!appId && Number(hit.id) > 0) appId = Number(hit.id);
        // v9 rule everywhere: a storesearch final of 0 is not a price —
        // only Steam's is_free may say FREE, so 0 goes through that gate.
        const fin = Number(hit.price?.final);
        if (Number.isFinite(fin) && fin > 0) price = fin / 100;
        else if ((hit.price == null || fin === 0) && hit.unpurchaseable !== true) {
          details = await steamDetails(Number(hit.id) > 0 ? Number(hit.id) : appId);
          if (details?.isFree === true) price = 0;
          else if (details && details.isFree === false) confirmedNotFree = true;
        }
      }
    }
    // v10: a missing release date comes from Steam's store record.
    if (!t.release_date && appId && !steamThrottled) {
      if (details === undefined) details = await steamDetails(appId);
      if (details?.releaseDate) patch.release_date = details.releaseDate;
    }
    if ((throttled || steamThrottled) && price == null) {
      // keep any release date we did get, but don't mark the price checked
      if (patch.release_date) await supabase.from("games").update({ release_date: patch.release_date }).eq("id", t.id);
      return false; // retry next run
    }
    if (price != null && !Number.isNaN(price)) patch.best_price = price;
    const wasZero = t.best_price != null && Number(t.best_price) === 0;
    if (price == null && confirmedNotFree && wasZero) patch.best_price = null;
    steamBackfill(t, appId, patch);
    await supabase.from("games").update(patch).eq("id", t.id);
    if (price == null && confirmedNotFree) {
      await supabase.from("game_prices").delete()
        .eq("game_id", t.id).eq("region", "US").eq("amount", 0);
    }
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
  const appId = Number(hit.id) > 0 ? Number(hit.id) : null;
  // deno-lint-ignore no-explicit-any
  const patch: any = {};
  steamBackfill(t, appId, patch);
  if (Object.keys(patch).length) {
    await supabase.from("games").update(patch).eq("id", t.id);
  }
  let amount: number | null = null;
  let currency = "USD";
  // Same v9 gate as priceUS: a final of 0 is only FREE via is_free.
  const fin = Number(hit.price?.final);
  if (Number.isFinite(fin) && fin > 0) {
    amount = fin / 100;
    currency = String(hit.price.currency ?? "USD");
  } else if ((hit.price == null || fin === 0) && hit.unpurchaseable !== true) {
    const d = await steamDetails(appId);
    if (d?.isFree === true) amount = 0;
    else if (d && d.isFree === false) {
      await supabase.from("game_prices").delete()
        .eq("game_id", t.id).eq("region", region).eq("amount", 0);
    }
  }
  if (amount == null || Number.isNaN(amount)) return false;
  await supabase.from("game_prices").upsert({
    game_id: t.id, region, currency,
    amount, checked_at: new Date().toISOString(),
  }, { onConflict: "game_id,region" });
  return true;
}

const TARGET_COLS =
  "id, title, steam_app_id, cover_url, platforms, store_links, best_price, cheapshark_game_id, release_date";

// deno-lint-ignore no-explicit-any
async function warmRegion(supabase: any, region: string, cutoff: string, limit: number) {
  const { data: have } = await supabase
    .from("game_prices").select("game_id")
    .eq("region", region).gt("checked_at", cutoff);
  const haveSet = new Set((have ?? []).map((x: { game_id: string }) => x.game_id));
  const { data: candidates } = await supabase
    .from("games")
    .select(TARGET_COLS)
    .or(PROVIDER_BACKED)
    .order("release_date", { ascending: false, nullsFirst: false })
    .limit(250);
  const targets = (candidates ?? []).filter((c: { id: string }) => !haveSet.has(c.id)).slice(0, limit);
  let priced = 0;
  for (let i = 0; i < targets.length; i += 8) {
    const rs = await Promise.all(
      // deno-lint-ignore no-explicit-any
      targets.slice(i, i + 8).map((t: any) => priceRegion(supabase, t, region)),
    );
    priced += rs.filter(Boolean).length;
  }
  return { checked: targets.length, priced };
}

Deno.serve(async (req: Request) => {
  throttled = false; // the worker can be reused between runs
  steamThrottled = false;
  csCache.clear();
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const report: Record<string, unknown> = {};

  // ---- on-demand single-region warm (fired when a user saves a new country) ----
  let askedRegion = "";
  let usLimit = 80;
  try {
    const body = await req.json();
    askedRegion = String(body?.region ?? "").trim().toUpperCase();
    const b = Number(body?.backfill);
    if (Number.isFinite(b) && b > 0) usLimit = Math.min(150, Math.floor(b));
  } catch (_) { /* no body = cron pass */ }
  if (/^[A-Z]{2}$/.test(askedRegion)) {
    if (askedRegion === "US") {
      return json({ US: { note: "US kept warm by the scheduled pass" } });
    }
    report[askedRegion] = await warmRegion(supabase, askedRegion, cutoff, 120);
    return json(report);
  }

  // ---- scheduled pass: US (EVERY catalog game whose price is older than
  // 24h or never checked, oldest first) + every region users have ----
  const { data: usTargets } = await supabase
    .from("games")
    .select(TARGET_COLS)
    .or(`best_price_checked_at.is.null,best_price_checked_at.lt.${cutoff}`)
    .order("best_price_checked_at", { ascending: true, nullsFirst: true })
    .limit(usLimit);
  await prefetchCheapshark(
    (usTargets ?? []).map((t) => Number(t.cheapshark_game_id)).filter((n) => n > 0),
  );
  let usPriced = 0;
  for (let i = 0; i < (usTargets ?? []).length; i += 3) {
    if (throttled && steamThrottled) break;
    const rs = await Promise.all(usTargets!.slice(i, i + 3).map((t) => priceUS(supabase, t)));
    usPriced += rs.filter(Boolean).length;
    await sleep(400);
  }
  report.us = { checked: usTargets?.length ?? 0, priced: usPriced, csBatched: csCache.size, throttled, steamThrottled };
  if (usLimit !== 80) return json(report); // catch-up run: US only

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
