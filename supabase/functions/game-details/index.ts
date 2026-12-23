// game-details v9 — on-demand enrichment when a game is opened:
// RAWG details (desc/screens/trailer/store links, 30d cache), US price
// check, INSTANT regional price for the caller's region, Steam-link and
// cover synthesis. v7: region-correct `price` object in the response
// (real store price first; clearly-flagged FX estimate otherwise) and
// cover backfill from the Steam header. v8: superset title matching is
// word-boundary only ("Grand Theft Auto VI" must never match "...Auto
// VIce City..."), and the estimate base falls back to the real US
// game_prices row when the best_price cache is empty.
// v9 (2026-12-20): "no price on Steam" is TBA, never $0 — free only when
// Steam's appdetails says is_free.
// v10 (NOT yet deployed): strict shared CheapShark price parse, the
// storesearch final=0 is_free gate, and '' covers respected as hides.
import { createClient } from "npm:@supabase/supabase-js@2";
import { csPrice } from "../_shared/csprice.ts";

const RAWG = "https://api.rawg.io/api";
const CS = "https://www.cheapshark.com/api/1.0";
const UA = { "User-Agent": "HyperHunt/0.6 (game details)" };

const EU_FAMILY = new Set(["GB", "DE", "FR", "ES", "IT", "NL", "PL", "SE", "NO", "AU", "NZ", "ZA"]);
const US_FAMILY = new Set(["US", "CA", "MX", "BR", "AR"]);

const STORE_PLATFORM: Record<number, string> = {
  1: "pc", 5: "pc", 9: "pc", 11: "pc",
  2: "xbox", 7: "xbox", 3: "playstation",
  6: "nintendo-switch", 4: "mobile", 8: "mobile",
};

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
}

function normTitle(t: string): string {
  return t.toLowerCase().replace(/[™®©]/g, "").replace(/[:–—-]/g, " ").replace(/\s+/g, " ").trim();
}

// Superset acceptance is on WHOLE WORDS only.
function containsWords(hay: string, needle: string): boolean {
  return ` ${hay} `.includes(` ${needle} `);
}

// deno-lint-ignore no-explicit-any
function pickMatch(cands: any[], title: string, nameOf: (x: any) => string): any | null {
  const want = normTitle(title);
  const exact = cands.find((x) => normTitle(nameOf(x)) === want);
  if (exact) return exact;
  const sup = cands.filter((x) => containsWords(normTitle(nameOf(x)), want));
  return sup.length === 1 ? sup[0] : null;
}

function jwtSub(req: Request): string | null {
  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload?.sub === "string" ? payload.sub : null;
  } catch (_) { return null; }
}

// deno-lint-ignore no-explicit-any
async function steamSearch(title: string, cc: string): Promise<any | null> {
  try {
    const r = await fetch(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&cc=${cc}&l=en`,
      { headers: UA },
    );
    if (!r.ok) return null;
    const b = await r.json();
    // deno-lint-ignore no-explicit-any
    return pickMatch((b?.items ?? []) as any[], title, (x) => String(x?.name ?? ""));
  } catch (_) { return null; }
}

// v9: true = Steam says free-to-play; false/null = not free or unknown.
async function steamIsFree(appId: number | null): Promise<boolean | null> {
  if (!appId || appId <= 0) return null;
  try {
    const r = await fetch(
      `https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`,
      { headers: UA },
    );
    if (!r.ok) return null;
    const b = await r.json();
    const e = b?.[String(appId)];
    if (!e?.success || !e?.data) return null;
    return e.data.is_free === true;
  } catch (_) { return null; }
}

async function eshopPrice(nsuid: string, country: string):
    Promise<{ amount: number; currency: string } | null> {
  try {
    const r = await fetch(
      `https://api.ec.nintendo.com/v1/price?country=${country}&lang=en&ids=${nsuid}`,
      { headers: UA },
    );
    if (!r.ok) return null;
    const b = await r.json();
    const p = b?.prices?.[0];
    if (!p || p?.sales_status === "not_found") return null;
    const raw = p?.discount_price?.raw_value ?? p?.regular_price?.raw_value;
    const currency = p?.discount_price?.currency ?? p?.regular_price?.currency;
    if (raw == null || !currency) return null;
    const amount = Number(raw);
    return Number.isNaN(amount) ? null : { amount, currency: String(currency) };
  } catch (_) { return null; }
}

// deno-lint-ignore no-explicit-any
async function nintendoNsuid(supabase: any, title: string, region: string): Promise<string | null> {
  if (EU_FAMILY.has(region)) {
    try {
      const url = `https://searching.nintendo-europe.com/en/select?q=${encodeURIComponent(title)}&fq=${encodeURIComponent('type:GAME AND (playable_on_txt:"HAC" OR playable_on_txt:"BEE")')}&rows=10&wt=json&start=0`;
      const r = await fetch(url, { headers: UA });
      if (!r.ok) return null;
      const b = await r.json();
      // deno-lint-ignore no-explicit-any
      const pick = pickMatch(b?.response?.docs ?? [], title, (d: any) => String(d?.title ?? ""));
      return pick?.nsuid_txt?.[0] ? String(pick.nsuid_txt[0]) : null;
    } catch (_) { return null; }
  }
  if (US_FAMILY.has(region)) {
    const { data } = await supabase.from("config").select("value")
      .eq("key", "nintendo_us_algolia_key").maybeSingle();
    if (!data?.value) return null;
    try {
      const r = await fetch(
        "https://u3b6gr4ua3-dsn.algolia.net/1/indexes/store_all_products_en_us/query",
        {
          method: "POST",
          headers: {
            "X-Algolia-Application-Id": "U3B6GR4UA3",
            "X-Algolia-API-Key": String(data.value),
            "Content-Type": "application/json",
            ...UA,
          },
          body: JSON.stringify({ query: title, hitsPerPage: 10, attributesToRetrieve: ["title", "nsuid"] }),
        },
      );
      if (!r.ok) return null;
      const b = await r.json();
      // deno-lint-ignore no-explicit-any
      const pick = pickMatch(b?.hits ?? [], title, (h: any) => String(h?.title ?? ""));
      return pick?.nsuid ? String(pick.nsuid) : null;
    } catch (_) { return null; }
  }
  return null;
}

Deno.serve(async (req: Request) => {
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* */ }
  const gameId: string | undefined = body?.game_id;
  if (!gameId) return json({ error: "game_id is required" }, 400);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: game, error } = await supabase
    .from("games").select("*").eq("id", gameId).single();
  if (error || !game) return json({ error: "game not found" }, 404);

  // Caller's region, resolved once (drives the instant check AND the
  // price object in the response).
  let region = "US";
  try {
    const uid = jwtSub(req);
    if (uid) {
      const { data: pref } = await supabase.from("user_preferences")
        .select("region").eq("user_id", uid).maybeSingle();
      region = String(pref?.region ?? "US").toUpperCase();
    }
  } catch (_) { /* default US */ }

  const key = Deno.env.get("RAWG_API_KEY");
  const staleCutoff = Date.now() - 30 * 86400000;
  const needsEnrich = game.rawg_id && key && (
    !game.details_refreshed_at || Date.parse(game.details_refreshed_at) < staleCutoff
  );

  if (needsEnrich) {
    try {
      const [dRes, sRes, mRes, stRes] = await Promise.all([
        fetch(`${RAWG}/games/${game.rawg_id}?key=${key}`, { headers: UA }),
        fetch(`${RAWG}/games/${game.rawg_id}/screenshots?key=${key}&page_size=8`, { headers: UA }),
        fetch(`${RAWG}/games/${game.rawg_id}/movies?key=${key}`, { headers: UA }),
        fetch(`${RAWG}/games/${game.rawg_id}/stores?key=${key}`, { headers: UA }),
      ]);
      // deno-lint-ignore no-explicit-any
      const patch: any = { details_refreshed_at: new Date().toISOString() };
      if (dRes.ok) {
        const d = await dRes.json();
        const desc = String(d.description_raw ?? "").trim();
        if (desc) patch.description = desc.slice(0, 2500);
        if (d.website) patch.website = String(d.website);
        const flags = new Set<string>(game.flags ?? []);
        // deno-lint-ignore no-explicit-any
        if ((d.tags ?? []).some((t: any) => t?.slug === "early-access")) flags.add("early-access");
        patch.flags = [...flags];
      }
      if (sRes.ok) {
        const s = await sRes.json();
        // deno-lint-ignore no-explicit-any
        patch.screenshots = (s.results ?? []).map((x: any) => x?.image).filter(Boolean).slice(0, 8);
      }
      if (mRes.ok) {
        const m = await mRes.json();
        const first = (m.results ?? [])[0];
        const url = first?.data?.max ?? first?.data?.["480"];
        if (url) patch.trailer_url = String(url);
      }
      if (stRes.ok) {
        const st = await stRes.json();
        const links = (st.results ?? [])
          // deno-lint-ignore no-explicit-any
          .map((x: any) => ({ store_id: Number(x?.store_id), url: String(x?.url ?? "") }))
          // deno-lint-ignore no-explicit-any
          .filter((x: any) => x.store_id > 0 && x.url.startsWith("http"));
        if (links.length) patch.store_links = links;
        if (!game.steam_app_id) {
          // deno-lint-ignore no-explicit-any
          const steam = links.find((l: any) => l.store_id === 1);
          const m2 = steam?.url?.match(/\/app\/(\d+)/);
          if (m2) patch.steam_app_id = Number(m2[1]);
        }
        if (!(game.platforms?.length) && links.length) {
          const inferred = [...new Set(
            // deno-lint-ignore no-explicit-any
            links.map((l: any) => STORE_PLATFORM[l.store_id]).filter(Boolean),
          )];
          if (inferred.length) patch.platforms = inferred;
        }
      }
      const { data: updated } = await supabase
        .from("games").update(patch).eq("id", gameId).select().single();
      if (updated) Object.assign(game, updated);
    } catch (_) { /* serve what we have */ }
  }

  // ---- US price on-demand (also feeds games.best_price cache) ----
  const priceStale = !game.best_price_checked_at ||
    Date.parse(game.best_price_checked_at) < Date.now() - 24 * 3600000;
  if (game.best_price == null && priceStale) {
    try {
      // deno-lint-ignore no-explicit-any
      let hit: any = null;
      if (game.steam_app_id) {
        const r = await fetch(`${CS}/games?steamAppID=${game.steam_app_id}`, { headers: UA });
        if (r.ok) hit = ((await r.json()) ?? [])[0] ?? null;
      }
      if (!hit) {
        const r = await fetch(`${CS}/games?title=${encodeURIComponent(game.title)}&limit=10`, { headers: UA });
        // deno-lint-ignore no-explicit-any
        if (r.ok) hit = pickMatch(((await r.json()) ?? []) as any[], game.title, (x) => String(x.external ?? ""));
      }
      let usPrice: number | null = null;
      // Strict CheapShark parse (shared rule): ''/'0.00'/junk is null,
      // never $0 FREE and never a NaN that skips the Steam fallback.
      if (hit) usPrice = csPrice(hit.cheapest);
      if (usPrice == null) {
        const sHit = await steamSearch(game.title, "US");
        // v9 rule: a storesearch final of 0 is NOT a price — only
        // Steam's is_free may say FREE, so a 0 goes through that gate.
        const fin = Number(sHit?.price?.final);
        if (Number.isFinite(fin) && fin > 0) usPrice = fin / 100;
        else if (sHit && (sHit.price == null || fin === 0) && sHit.unpurchaseable !== true) {
          if (await steamIsFree(Number(sHit.id) > 0 ? Number(sHit.id) : null) === true) usPrice = 0;
        }
        if (sHit && !game.steam_app_id && Number(sHit.id) > 0) game.steam_app_id = Number(sHit.id);
      }
      if (usPrice == null && (game.platforms ?? []).includes("nintendo-switch")) {
        const nsuid = await nintendoNsuid(supabase, game.title, "US");
        if (nsuid) {
          const p = await eshopPrice(nsuid, "US");
          if (p) usPrice = p.amount;
        }
      }
      // deno-lint-ignore no-explicit-any
      const patch: any = { best_price_checked_at: new Date().toISOString() };
      if (usPrice != null && !Number.isNaN(usPrice)) patch.best_price = usPrice;
      if (hit && !game.steam_app_id && Number(hit.steamAppID) > 0) patch.steam_app_id = Number(hit.steamAppID);
      const { data: updated } = await supabase
        .from("games").update(patch).eq("id", gameId).select().single();
      if (updated) Object.assign(game, updated);
      if (usPrice != null && !Number.isNaN(usPrice)) {
        await supabase.from("game_prices").upsert({
          game_id: gameId, region: "US", currency: "USD",
          amount: usPrice, checked_at: new Date().toISOString(),
        }, { onConflict: "game_id,region" });
      }
    } catch (_) { /* best-effort */ }
  }

  // ---- INSTANT regional price for the caller's own region ----
  try {
    if (region !== "US") {
      const { data: row } = await supabase.from("game_prices")
        .select("checked_at").eq("game_id", gameId).eq("region", region).maybeSingle();
      const fresh = row && Date.parse(row.checked_at) > Date.now() - 24 * 3600000;
      if (!fresh) {
        let price: { amount: number; currency: string } | null = null;
        const sHit = await steamSearch(game.title, region);
        // Same v9 gate as the US block: 0 is only FREE via is_free.
        const fin = Number(sHit?.price?.final);
        if (Number.isFinite(fin) && fin > 0) {
          price = { amount: fin / 100, currency: String(sHit.price.currency ?? "USD") };
        } else if (sHit && (sHit.price == null || fin === 0) && sHit.unpurchaseable !== true) {
          if (await steamIsFree(Number(sHit.id) > 0 ? Number(sHit.id) : null) === true) {
            price = { amount: 0, currency: "USD" };
          }
        }
        if (!price && (game.platforms ?? []).includes("nintendo-switch")) {
          const nsuid = await nintendoNsuid(supabase, game.title, region);
          if (nsuid) price = await eshopPrice(nsuid, region);
        }
        if (price) {
          await supabase.from("game_prices").upsert({
            game_id: gameId, region, currency: price.currency,
            amount: price.amount, checked_at: new Date().toISOString(),
          }, { onConflict: "game_id,region" });
        }
      }
    }
  } catch (_) { /* best-effort */ }

  // ---- Steam-link + cover synthesis ----
  try {
    const links = Array.isArray(game.store_links) ? [...game.store_links] : [];
    // deno-lint-ignore no-explicit-any
    const hasSteam = links.some((l: any) => Number(l?.store_id) === 1);
    // deno-lint-ignore no-explicit-any
    const patch: any = {};
    if (game.steam_app_id && !hasSteam) {
      links.push({ store_id: 1, url: `https://store.steampowered.com/app/${game.steam_app_id}` });
      patch.store_links = links;
      if (!(game.platforms?.length)) patch.platforms = ["pc"];
    }
    // cover_hide_semantics: '' means verify-covers DELIBERATELY hid this
    // cover (no working art exists anywhere) — respect it. Only a NULL
    // cover (accidental wipe) gets the visible-beats-hidden Steam
    // fallback, same rule as the prefer_real_cover trigger.
    if (game.steam_app_id && game.cover_url == null) {
      patch.cover_url =
        `https://cdn.cloudflare.steamstatic.com/steam/apps/${game.steam_app_id}/header.jpg`;
    }
    if (Object.keys(patch).length) {
      const { data: updated } = await supabase
        .from("games").update(patch).eq("id", gameId).select().single();
      if (updated) Object.assign(game, updated);
    }
  } catch (_) { /* best-effort */ }

  // ---- region-correct price object for the response ----
  // real store price > clearly-flagged FX estimate of the US price > null
  let price: { amount: number; currency: string; estimated: boolean; region: string } | null = null;
  try {
    const { data: row } = await supabase.from("game_prices")
      .select("amount, currency").eq("game_id", gameId).eq("region", region).maybeSingle();
    if (row?.amount != null) {
      price = { amount: Number(row.amount), currency: String(row.currency), estimated: false, region };
    } else {
      // estimate base: best_price cache, else the real US price row
      let baseUsd: number | null = game.best_price != null ? Number(game.best_price) : null;
      if (baseUsd == null) {
        const { data: us } = await supabase.from("game_prices")
          .select("amount").eq("game_id", gameId).eq("region", "US").maybeSingle();
        if (us?.amount != null) baseUsd = Number(us.amount);
      }
      if (baseUsd != null && region === "US") {
        price = { amount: baseUsd, currency: "USD", estimated: false, region };
      } else if (baseUsd != null) {
        const { data: rc } = await supabase.from("region_currencies")
          .select("currency").eq("region", region).maybeSingle();
        if (rc?.currency) {
          const { data: fx } = await supabase.from("fx_rates")
            .select("per_usd").eq("currency", rc.currency).maybeSingle();
          if (fx?.per_usd != null) {
            const zeroDecimal = rc.currency === "KRW" || rc.currency === "JPY";
            const raw = baseUsd * Number(fx.per_usd);
            const amount = zeroDecimal ? Math.round(raw) : Math.round(raw * 100) / 100;
            price = { amount, currency: String(rc.currency), estimated: true, region };
          }
        }
      }
    }
  } catch (_) { /* price stays null */ }

  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: deals } = await supabase
    .from("deals")
    .select("id, price, retail_price, discount_pct, deal_url, fetched_at, stores(name, icon_url)")
    .eq("game_id", gameId)
    .gt("fetched_at", cutoff)
    .order("price", { ascending: true });

  return json({ game, deals: deals ?? [], price });
});
