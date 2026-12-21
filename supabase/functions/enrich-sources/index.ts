// enrich-sources v3 (2026-12-21) — extra FREE data sources, fallback only.
// Never overwrites a value that is already set: it only fills gaps that the
// main jobs (refresh-catalog, enrich-prices, sweep-new-games) left empty.
// Every write is logged in public.source_fills (old + new value) for undo.
//
//   1) IGDB (existing free Twitch app keys): for IGDB-linked games with no
//      Steam id / no release date / no picture -> Steam app id (so the main
//      price job can then price it from Steam), exact release date (day
//      precision only, full release only: no alpha/beta/early-access or
//      playtest dates), cover art.
//   2) Wikidata (CC0, no key): Steam-linked games with no release date ->
//      publication date, day precision only, earliest one. v2: dates tagged
//      as early access / alpha / beta (qualifiers P548, P3831) or deprecated
//      are ignored (v1 gave Kingdom Come its 2015 backer-alpha date).
//   3) SteamSpy (no key, 1 request/second): Steam-linked games that the main
//      price job tried but couldn't price -> Steam's current US price as
//      SteamSpy reports it. Only when SteamSpy's app name matches our title
//      (so an edition never gets its base game's price) and price > 0
//      (never marks anything free).
// Body: {"preview":true} = read-only report. {"only":"igdb"|"wikidata"|"steamspy"}.
// Turn off: select cron.unschedule('enrich-sources');
import { createClient } from "npm:@supabase/supabase-js@2";

const UA = { "User-Agent": "HyperHunt/0.7 (game catalog enrichment; https://ypykcfkmowgkmhrvgnhc.supabase.co)" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DAY = 86400 * 1000;
const today = () => new Date().toISOString().slice(0, 10);

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), { status, headers: { "Content-Type": "application/json" } });
}
function norm(t: string): string {
  return t.toLowerCase().replace(/[™®©]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

// deno-lint-ignore no-explicit-any
type SB = any;
let preview = false;
// deno-lint-ignore no-explicit-any
const report: Record<string, any> = {};

async function recentlyChecked(sb: SB, source: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const cutoff = new Date(Date.now() - DAY).toISOString();
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await sb.from("source_checks").select("game_id")
      .eq("source", source).gt("checked_at", cutoff).in("game_id", ids.slice(i, i + 200));
    for (const r of data ?? []) out.add(r.game_id);
  }
  return out;
}
async function markChecked(sb: SB, source: string, ids: string[], note?: string) {
  if (preview || !ids.length) return;
  await sb.from("source_checks").upsert(
    ids.map((game_id) => ({ game_id, source, checked_at: new Date().toISOString(), note: note ?? null })),
    { onConflict: "game_id,source" },
  );
}
// Fill one field only if it is still empty (guarded in the UPDATE itself).
async function fill(sb: SB, g: SB, field: string, value: unknown, source: string): Promise<boolean> {
  if (preview) return true;
  let q = sb.from("games").update({ [field]: value }).eq("id", g.id);
  q = field === "cover_url" ? q.or("cover_url.is.null,cover_url.eq.") : q.is(field, null);
  const { data, error } = await q.select("id");
  if (error || !data?.length) return false;
  await sb.from("source_fills").insert({ game_id: g.id, field, source, old_value: g[field] ?? null, new_value: value });
  return true;
}

// ---------------- 1) IGDB ----------------
async function igdbToken(sb: SB): Promise<string | null> {
  const id = Deno.env.get("IGDB_CLIENT_ID"), secret = Deno.env.get("IGDB_CLIENT_SECRET");
  if (!id || !secret) return null;
  const { data: tok } = await sb.from("config").select("value").eq("key", "igdb_token").maybeSingle();
  const { data: exp } = await sb.from("config").select("value").eq("key", "igdb_token_expiry").maybeSingle();
  if (tok?.value && exp?.value && Date.parse(exp.value) > Date.now() + 60000) return tok.value;
  const r = await fetch(`https://id.twitch.tv/oauth2/token?client_id=${id}&client_secret=${secret}&grant_type=client_credentials`, { method: "POST" });
  if (!r.ok) return null;
  const b = await r.json();
  const token = String(b.access_token ?? "");
  if (!token) return null;
  await sb.from("config").upsert([
    { key: "igdb_token", value: token, description: "IGDB app token (auto)" },
    { key: "igdb_token_expiry", value: new Date(Date.now() + Number(b.expires_in ?? 3600) * 1000).toISOString(), description: "IGDB token expiry (auto)" },
  ], { onConflict: "key" });
  return token;
}

// deno-lint-ignore no-explicit-any
function fullDate(g: any): string | null {
  // earliest release date IGDB gives to the DAY ("Mar 14, 2027"; not "Q1 2027"/"2027"/"TBD")
  let best: number | null = null;
  for (const rd of g.release_dates ?? []) {
    if (!rd?.date || !/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(String(rd?.human ?? ""))) continue;
    // v3: only a FULL release counts. Alpha / beta / early access / playtest
    // dates are skipped (v2 dated Deadlock and Soulframe by their playtests).
    const st = String(rd?.status?.name ?? "");
    if (st && !/full release/i.test(st)) continue;
    if (best === null || rd.date < best) best = rd.date;
  }
  return best === null ? null : new Date(best * 1000).toISOString().slice(0, 10);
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

async function runIgdb(sb: SB) {
  const out = { candidates: 0, steam_ids: 0, release_dates: 0, covers: 0, skipped_steam_taken: [] as string[], errors: [] as string[], sample: [] as string[] };
  const { data: rows } = await sb.from("games")
    .select("id,title,igdb_id,steam_app_id,release_date,cover_url,store_links,platforms")
    .not("igdb_id", "is", null)
    .or("steam_app_id.is.null,release_date.is.null,cover_url.is.null,cover_url.eq.")
    .limit(400);
  const recent = await recentlyChecked(sb, "igdb", (rows ?? []).map((r: SB) => r.id));
  const targets = (rows ?? []).filter((r: SB) => !recent.has(r.id)).slice(0, 200);
  out.candidates = targets.length;
  if (!targets.length) return out;
  const token = await igdbToken(sb);
  if (!token) { out.errors.push("IGDB credentials unavailable"); return out; }
  const { data: steamRows } = await sb.from("games").select("steam_app_id").not("steam_app_id", "is", null).limit(5000);
  const taken = new Set((steamRows ?? []).map((r: SB) => Number(r.steam_app_id)));
  for (let i = 0; i < targets.length; i += 100) {
    const chunk = targets.slice(i, i + 100);
    let hits: SB[] = [];
    try {
      const r = await fetch("https://api.igdb.com/v4/games", {
        method: "POST",
        headers: { "Client-ID": Deno.env.get("IGDB_CLIENT_ID")!, Authorization: `Bearer ${token}`, Accept: "application/json" },
        body: `fields id,name,cover.image_id,release_dates.date,release_dates.human,release_dates.status.name,game_status,external_games.uid,external_games.external_game_source,external_games.category; where id = (${chunk.map((c: SB) => c.igdb_id).join(",")}); limit 100;`,
      });
      if (!r.ok) { out.errors.push(`igdb ${r.status}`); break; }
      hits = await r.json();
    } catch (e) { out.errors.push(String(e)); break; }
    await sleep(300);
    const byId = new Map(hits.map((h) => [Number(h.id), h]));
    for (const g of chunk) {
      const h = byId.get(Number(g.igdb_id));
      if (!h) continue;
      const sid = steamIdOf(h);
      if (!g.steam_app_id && sid) {
        if (taken.has(sid)) out.skipped_steam_taken.push(g.title);
        else if (await fill(sb, g, "steam_app_id", sid, "igdb")) {
          taken.add(sid); out.steam_ids++;
          // Steam store link for the store button (same shape the price job uses)
          const links = Array.isArray(g.store_links) ? [...g.store_links] : [];
          if (!preview && !links.some((l: SB) => Number(l?.store_id) === 1)) {
            links.push({ store_id: 1, url: `https://store.steampowered.com/app/${sid}` });
            await sb.from("games").update({ store_links: links }).eq("id", g.id);
            await sb.from("source_fills").insert({ game_id: g.id, field: "store_links", source: "igdb", old_value: g.store_links ?? null, new_value: links });
          }
        }
      }
      // game_status: 0 = released; 2/3/4 = alpha/beta/early access; 5-8 offline/cancelled/rumored/delisted
      const gs = typeof h.game_status === "number" ? h.game_status : (h.game_status?.id ?? null);
      const d = gs === null || gs === 0 ? fullDate(h) : null;
      if (!g.release_date && d && await fill(sb, g, "release_date", d, "igdb")) {
        out.release_dates++;
        if (out.sample.length < 40) out.sample.push(`${g.title}: ${d}`);
      }
      if (!g.cover_url && h.cover?.image_id &&
        await fill(sb, g, "cover_url", `https://images.igdb.com/igdb/image/upload/t_cover_big/${h.cover.image_id}.jpg`, "igdb")) out.covers++;
    }
    await markChecked(sb, "igdb", chunk.map((c: SB) => c.id));
  }
  return out;
}

// ---------------- 2) Wikidata ----------------
async function runWikidata(sb: SB) {
  const out = { candidates: 0, release_dates: 0, errors: [] as string[], sample: [] as string[] };
  const { data: rows } = await sb.from("games").select("id,title,steam_app_id,release_date")
    .not("steam_app_id", "is", null).is("release_date", null).limit(500);
  const recent = await recentlyChecked(sb, "wikidata", (rows ?? []).map((r: SB) => r.id));
  const targets = (rows ?? []).filter((r: SB) => !recent.has(r.id)).slice(0, 200);
  out.candidates = targets.length;
  for (let i = 0; i < targets.length; i += 100) {
    const chunk = targets.slice(i, i + 100);
    const values = [...new Set(chunk.map((c: SB) => `"${Number(c.steam_app_id)}"`))].join(" ");
    const q = `SELECT ?steam (MIN(?d) AS ?date) WHERE { VALUES ?steam { ${values} } ?item wdt:P1733 ?steam . ?item p:P577 ?st . ?st wikibase:rank ?rank . FILTER(?rank != wikibase:DeprecatedRank) ?st psv:P577 ?tv . ?tv wikibase:timeValue ?d ; wikibase:timePrecision 11 . FILTER NOT EXISTS { ?st pq:P548 ?vt } FILTER NOT EXISTS { ?st pq:P3831 ?role } } GROUP BY ?steam`;
    let bindings: SB[] = [];
    try {
      const r = await fetch("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q), {
        headers: { ...UA, Accept: "application/sparql-results+json" },
      });
      if (!r.ok) { out.errors.push(`wikidata ${r.status}`); break; }
      bindings = (await r.json())?.results?.bindings ?? [];
    } catch (e) { out.errors.push(String(e)); break; }
    const dateBySteam = new Map<number, string>();
    for (const b of bindings) {
      const d = String(b?.date?.value ?? "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > "1975") dateBySteam.set(Number(b.steam.value), d);
    }
    for (const g of chunk) {
      const d = dateBySteam.get(Number(g.steam_app_id));
      if (d && await fill(sb, g, "release_date", d, "wikidata")) {
        out.release_dates++;
        if (out.sample.length < (preview ? 200 : 10)) out.sample.push(`${g.title}: ${d}`);
      }
    }
    await markChecked(sb, "wikidata", chunk.map((c: SB) => c.id));
    await sleep(1000);
  }
  return out;
}

// ---------------- 3) SteamSpy ----------------
async function runSteamSpy(sb: SB, max: number) {
  const out = { candidates: 0, prices: 0, name_mismatch: 0, no_price: 0, errors: [] as string[], sample: [] as string[] };
  const { data: rows } = await sb.from("games")
    .select("id,title,steam_app_id,best_price,release_date,best_price_checked_at")
    .not("steam_app_id", "is", null).is("best_price", null)
    .not("best_price_checked_at", "is", null) // the main price job already tried
    .or(`release_date.is.null,release_date.lte.${today()}`)
    .limit(400);
  const recent = await recentlyChecked(sb, "steamspy", (rows ?? []).map((r: SB) => r.id));
  const targets = (rows ?? []).filter((r: SB) => !recent.has(r.id)).slice(0, max);
  out.candidates = targets.length;
  for (const g of targets) {
    let note = "no price";
    try {
      const r = await fetch(`https://steamspy.com/api.php?request=appdetails&appid=${Number(g.steam_app_id)}`, { headers: UA });
      if (r.status === 429) { out.errors.push("steamspy 429"); break; }
      if (!r.ok) { out.errors.push(`steamspy ${r.status}`); await sleep(1100); continue; }
      const b = await r.json();
      const cents = Number(b?.price);
      if (!b?.name || norm(String(b.name)) !== norm(String(g.title))) { out.name_mismatch++; note = "name mismatch"; }
      else if (Number.isFinite(cents) && cents > 0) {
        const amount = cents / 100;
        if (await fill(sb, g, "best_price", amount, "steamspy")) {
          out.prices++;
          note = `price ${amount}`;
          if (out.sample.length < 8) out.sample.push(`${g.title}: $${amount}`);
          if (!preview) {
            await sb.from("games").update({ best_price_checked_at: new Date().toISOString() }).eq("id", g.id);
            const { data: have } = await sb.from("game_prices").select("game_id").eq("game_id", g.id).eq("region", "US").maybeSingle();
            if (!have) {
              await sb.from("game_prices").insert({ game_id: g.id, region: "US", currency: "USD", amount, checked_at: new Date().toISOString() });
              await sb.from("source_fills").insert({ game_id: g.id, field: "game_prices.US", source: "steamspy", old_value: null, new_value: amount });
            }
          }
        }
      } else out.no_price++;
    } catch (e) { out.errors.push(String(e)); }
    await markChecked(sb, "steamspy", [g.id], note);
    await sleep(1100); // SteamSpy asks for at most 1 request per second
  }
  return out;
}

Deno.serve(async (req: Request) => {
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  let body: SB = {};
  try { body = await req.json(); } catch (_) { /* cron */ }
  preview = body?.preview === true;
  for (const k of Object.keys(report)) delete report[k];
  const only = String(body?.only ?? "");
  const { data: last } = await sb.from("config").select("value").eq("key", "last_enrich_sources").maybeSingle();
  if (!preview && last && Date.now() - Date.parse(last.value) < 10 * 60 * 1000) return json({ skipped: "ran less than 10 minutes ago" });
  if (!preview) await sb.from("config").upsert({ key: "last_enrich_sources", value: new Date().toISOString(), description: "set by enrich-sources" }, { onConflict: "key" });
  report.preview = preview;
  if (!only || only === "igdb") report.igdb = await runIgdb(sb);
  if (!only || only === "wikidata") report.wikidata = await runWikidata(sb);
  if (!only || only === "steamspy") report.steamspy = await runSteamSpy(sb, Math.min(60, Number(body?.steamspy_max ?? 40)));
  if (!preview) await sb.from("config").upsert({ key: "last_enrich_sources_result", value: JSON.stringify({ at: new Date().toISOString(), ...report }).slice(0, 4000), description: "set by enrich-sources" }, { onConflict: "key" });
  return json(report);
});
