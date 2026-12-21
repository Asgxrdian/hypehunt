// enrich-console-prices v4 — Nintendo eShop, BOTH families:
//   EU family:  keyless searching.nintendo-europe.com (HAC + BEE)
//   US family:  algolia US index with a SELF-HEALING key — cached in
//               config, re-extracted from nintendo.com's own bundles
//               whenever Nintendo rotates it.
// Price via api.ec.nintendo.com per country. Only fills games/regions
// with no fresh price row. No confident match = stays TBA (honest).
// v4: WORD-BOUNDARY matching ("Grand Theft Auto VI" must never match
// "...Auto VIce City..."), IGDB-ingested games included, and US prices
// also fill the games.best_price cache (FX estimates build on it).
import { createClient } from "npm:@supabase/supabase-js@2";

const UA = { "User-Agent": "HyperHunt/0.6 (console prices)" };
const BROWSER_UA = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
};

const EU_FAMILY = new Set(["GB", "DE", "FR", "ES", "IT", "NL", "PL", "SE", "NO", "AU", "NZ", "ZA"]);
const US_FAMILY = new Set(["US", "CA", "MX", "BR", "AR"]);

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
function pickDoc(docs: any[], title: string, nameOf: (d: any) => string): any | null {
  const want = normTitle(title);
  const exact = docs.find((d) => normTitle(nameOf(d)) === want);
  if (exact) return exact;
  const sup = docs.filter((d) => containsWords(normTitle(nameOf(d)), want));
  return sup.length === 1 ? sup[0] : null;
}

// ---------- US key: cache + self-healing extraction ----------
// deno-lint-ignore no-explicit-any
async function getUsKey(supabase: any): Promise<string | null> {
  const { data } = await supabase.from("config").select("value")
    .eq("key", "nintendo_us_algolia_key").maybeSingle();
  return data?.value ?? null;
}

// deno-lint-ignore no-explicit-any
async function extractUsKey(supabase: any): Promise<string | null> {
  const candidates = new Set<string>();
  const bundles = new Set<string>();
  const harvest = (text: string) => {
    for (const m of text.matchAll(/[aA]pi[_-]?[kK]ey["']?\s*[:=]\s*["']([a-f0-9]{32})["']/g)) candidates.add(m[1]);
    for (const m of text.matchAll(/U3B6GR4UA3/g)) {
      const w = text.slice(Math.max(0, m.index! - 120), m.index! + 120);
      for (const k of w.matchAll(/["']([a-f0-9]{32})["']/g)) candidates.add(k[1]);
    }
  };
  for (const page of ["https://www.nintendo.com/us/search/", "https://www.nintendo.com/us/store/"]) {
    try {
      const r = await fetch(page, { headers: BROWSER_UA });
      if (!r.ok) continue;
      const html = await r.text();
      harvest(html);
      for (const m of html.matchAll(/src="(https?:\/\/[^"]+\.js[^"]*)"/g)) bundles.add(m[1]);
      for (const m of html.matchAll(/src="(\/[^"]+\.js[^"]*)"/g)) bundles.add(`https://www.nintendo.com${m[1]}`);
      for (const m of html.matchAll(/"(\/_next\/static\/[^"]+\.js)"/g)) bundles.add(`https://www.nintendo.com${m[1]}`);
    } catch (_) { /* continue */ }
  }
  for (const u of [...bundles].slice(0, 20)) {
    if (candidates.size >= 25) break;
    try {
      const r = await fetch(u, { headers: BROWSER_UA });
      if (!r.ok) continue;
      const js = await r.text();
      if (/algolia|U3B6GR4UA3/i.test(js)) harvest(js);
    } catch (_) { /* skip */ }
  }
  for (const key of [...candidates].slice(0, 25)) {
    const hits = await usSearch("mario", key);
    if (hits !== null) {
      await supabase.from("config").upsert({
        key: "nintendo_us_algolia_key", value: key,
        description: "auto-extracted from nintendo.com (self-healing)",
      }, { onConflict: "key" });
      return key;
    }
  }
  return null;
}

// deno-lint-ignore no-explicit-any
async function usSearch(q: string, key: string): Promise<any[] | null> {
  try {
    const r = await fetch(
      "https://u3b6gr4ua3-dsn.algolia.net/1/indexes/store_all_products_en_us/query",
      {
        method: "POST",
        headers: {
          "X-Algolia-Application-Id": "U3B6GR4UA3",
          "X-Algolia-API-Key": key,
          "Content-Type": "application/json",
          ...UA,
        },
        body: JSON.stringify({ query: q, hitsPerPage: 10, attributesToRetrieve: ["title", "nsuid"] }),
      },
    );
    if (!r.ok) return null;
    const b = await r.json();
    return b?.hits ?? [];
  } catch (_) { return null; }
}

// deno-lint-ignore no-explicit-any
async function nsuidUS(supabase: any, title: string): Promise<string | null> {
  let key = await getUsKey(supabase);
  let hits = key ? await usSearch(title, key) : null;
  if (hits === null) {
    key = await extractUsKey(supabase);
    hits = key ? await usSearch(title, key) : null;
  }
  if (!hits) return null;
  // deno-lint-ignore no-explicit-any
  const pick = pickDoc(hits, title, (d: any) => String(d?.title ?? ""));
  return pick?.nsuid ? String(pick.nsuid) : null;
}

async function nsuidEU(title: string): Promise<string | null> {
  try {
    const url = `https://searching.nintendo-europe.com/en/select?q=${encodeURIComponent(title)}&fq=${encodeURIComponent('type:GAME AND (playable_on_txt:"HAC" OR playable_on_txt:"BEE")')}&rows=10&wt=json&start=0`;
    const r = await fetch(url, { headers: UA });
    if (!r.ok) return null;
    const b = await r.json();
    // deno-lint-ignore no-explicit-any
    const pick = pickDoc(b?.response?.docs ?? [], title, (d: any) => String(d?.title ?? ""));
    return pick?.nsuid_txt?.[0] ? String(pick.nsuid_txt[0]) : null;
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

Deno.serve(async (req: Request) => {
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch (_) { /* */ }
  const onlyGameId: string | undefined = body?.game_id;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: regRows } = await supabase.from("user_preferences").select("region");
  const userRegions = [...new Set((regRows ?? []).map((r) => String(r.region ?? "US").toUpperCase()))];
  // Always maintain US (it's the app default); add each user's region.
  const regions = [...new Set(["US", ...userRegions])]
    .filter((r) => EU_FAMILY.has(r) || US_FAMILY.has(r)).slice(0, 6);

  let q = supabase
    .from("games")
    .select("id, title, platforms, best_price")
    .or("rawg_id.not.is.null,igdb_id.not.is.null")
    .contains("platforms", ["nintendo-switch"])
    .order("release_date", { ascending: false, nullsFirst: false })
    .limit(20);
  if (onlyGameId) {
    q = supabase.from("games").select("id, title, platforms, best_price").eq("id", onlyGameId).limit(1);
  }
  const { data: targets } = await q;
  if (!targets?.length) return json({ checked: 0 });

  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: have } = await supabase
    .from("game_prices").select("game_id, region").gt("checked_at", cutoff);
  const haveSet = new Set((have ?? []).map((x) => `${x.game_id}:${x.region}`));

  let wrote = 0;
  const sample: Record<string, string> = {};
  for (const t of targets) {
    const missing = regions.filter((r) => !haveSet.has(`${t.id}:${r}`));
    if (!missing.length) continue;
    const needUS = missing.some((r) => US_FAMILY.has(r));
    const needEU = missing.some((r) => EU_FAMILY.has(r));
    const usN = needUS ? await nsuidUS(supabase, t.title) : null;
    const euN = needEU ? await nsuidEU(t.title) : null;
    for (const region of missing) {
      const nsuid = US_FAMILY.has(region) ? usN : euN;
      if (!nsuid) continue;
      const price = await eshopPrice(nsuid, region);
      if (!price) continue;
      await supabase.from("game_prices").upsert({
        game_id: t.id, region, currency: price.currency,
        amount: price.amount, checked_at: new Date().toISOString(),
      }, { onConflict: "game_id,region" });
      // US price also fills the best_price cache (base for FX estimates).
      if (region === "US" && t.best_price == null) {
        await supabase.from("games")
          .update({ best_price: price.amount, best_price_checked_at: new Date().toISOString() })
          .eq("id", t.id).is("best_price", null);
      }
      wrote++;
      if (!sample[t.title]) sample[t.title] = `${price.amount} ${price.currency} (${region})`;
    }
  }

  return json({ regions, checked: targets.length, priceRowsWritten: wrote, sample });
});
