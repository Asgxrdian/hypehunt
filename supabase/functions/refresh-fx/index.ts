// refresh-fx v1 — daily USD reference rates for ESTIMATED prices only
// (never shown as real store prices; the client renders them with "~").
// Source: frankfurter.app — ECB reference rates, keyless, free.
import { createClient } from "npm:@supabase/supabase-js@2";

// Currencies our supported regions use (region_currencies table).
const WANTED = new Set([
  "CAD", "MXN", "BRL", "GBP", "EUR", "PLN", "SEK", "NOK", "TRY",
  "JPY", "KRW", "INR", "AUD", "NZD", "ZAR",
]);

Deno.serve(async (_req: Request) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  try {
    const r = await fetch("https://api.frankfurter.app/latest?from=USD");
    if (!r.ok) {
      return new Response(JSON.stringify({ error: `frankfurter ${r.status}` }), { status: 502 });
    }
    const body = await r.json();
    const rates = body?.rates ?? {};
    const rows = [{ currency: "USD", per_usd: 1, fetched_at: new Date().toISOString() }];
    for (const [cur, val] of Object.entries(rates)) {
      const n = Number(val);
      if (WANTED.has(cur) && n > 0 && Number.isFinite(n)) {
        rows.push({ currency: cur, per_usd: n, fetched_at: new Date().toISOString() });
      }
    }
    const { error } = await supabase.from("fx_rates")
      .upsert(rows, { onConflict: "currency" });
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    return new Response(JSON.stringify({ updated: rows.length, date: body?.date ?? null }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500 });
  }
});
