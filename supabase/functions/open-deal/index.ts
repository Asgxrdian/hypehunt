// open-deal v2 (NOT yet deployed; live is v1) — the "Get deal" button hits this instead of a stored
// CheapShark redirect. CheapShark deal ids rotate whenever a price
// changes, so a stored link can strand the user on cheapshark.com.
// This resolves the game's CURRENT deal at tap time and 302s to it:
//   1. live CheapShark deal at the SAME store (what the button promised)
//   2. else the game's current cheapest live deal at any store
//   3. else the stored deal id (may still work)
//   4. else the game's Steam page
// Public GET by design (verify_jwt off): it reads only our own deals row
// by uuid and redirects to CheapShark/Steam — no user data involved.
import { createClient } from "npm:@supabase/supabase-js@2";

const UA = { "User-Agent": "HyperHunt/0.8 (open deal)" };
const go = (url: string) =>
  new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });

Deno.serve(async (req: Request) => {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("bad deal id", { status: 400 });

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: deal } = await sb.from("deals")
    .select("id, cheapshark_deal_id, game_id, store_id, stores(cheapshark_store_id), games(title, cheapshark_game_id, steam_app_id)")
    .eq("id", id).maybeSingle();
  if (!deal) return new Response("deal not found", { status: 404 });

  // deno-lint-ignore no-explicit-any
  const game: any = deal.games;
  // deno-lint-ignore no-explicit-any
  const store: any = deal.stores;
  const wantStore = Number(store?.cheapshark_store_id ?? 0);

  if (game?.cheapshark_game_id) {
    try {
      const r = await fetch(`https://www.cheapshark.com/api/1.0/games?id=${Number(game.cheapshark_game_id)}`, { headers: UA });
      if (r.ok) {
        const b = await r.json();
        // CheapShark serves prices as strings, and Number('')/Number(null)
        // are 0 — a deal row with a MISSING price must never pose as a
        // $0 deal and outrank the real cheapest one. Only plain decimal
        // prices count; a genuine "0.00" (100%-off giveaway) stays, as
        // routing the user to it is exactly right.
        // deno-lint-ignore no-explicit-any
        const live = ((b?.deals ?? []) as any[])
          .map((d) => ({ dealID: String(d?.dealID ?? ""), storeID: Number(d?.storeID), raw: String(d?.price ?? "").trim() }))
          .filter((d) => d.dealID && /^\d+(\.\d+)?$/.test(d.raw))
          .map((d) => ({ dealID: d.dealID, storeID: d.storeID, price: Number(d.raw) }));
        const same = live.filter((d) => d.storeID === wantStore).sort((a, b2) => a.price - b2.price)[0];
        const any = live.sort((a, b2) => a.price - b2.price)[0];
        const pick = same ?? any;
        if (pick) return go(`https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(pick.dealID)}`);
      }
    } catch (_) { /* fall through */ }
  }
  if (deal.cheapshark_deal_id) {
    return go(`https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(String(deal.cheapshark_deal_id))}`);
  }
  if (game?.steam_app_id) return go(`https://store.steampowered.com/app/${Number(game.steam_app_id)}`);
  return new Response("no live deal", { status: 404 });
});
