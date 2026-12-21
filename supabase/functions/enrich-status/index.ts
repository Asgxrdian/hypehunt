// enrich-status v4 — release-status pass over the catalog:
//   IGDB (via Twitch OAuth): alpha / beta / early-access status
//   Steam appdetails (keyless): "has a demo" flag
// Runs daily after the catalog refresh; 50 games per run, oldest-checked
// first, re-checked weekly. Honesty rule: a flag is only ever set from
// provider data, never guessed.
// v2: IGDB deprecated `status` in favor of `game_status` — the old field
// is silently absent from responses, so flags never landed.
// v3: IGDB-ingested games (rawg_id null) are checked too.
// v4: STANDING RULE support — the same IGDB batch also returns cover art,
// which backfills any game still missing a picture.
import { createClient } from "npm:@supabase/supabase-js@2";

function json(x: unknown, status = 200): Response {
  return new Response(JSON.stringify(x), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// deno-lint-ignore no-explicit-any
async function igdbToken(supabase: any): Promise<string | null> {
  const id = Deno.env.get("IGDB_CLIENT_ID");
  const secret = Deno.env.get("IGDB_CLIENT_SECRET");
  if (!id || !secret) return null;

  const { data: tok } = await supabase
    .from("config").select("value").eq("key", "igdb_token").maybeSingle();
  const { data: exp } = await supabase
    .from("config").select("value").eq("key", "igdb_token_expiry").maybeSingle();
  if (tok?.value && exp?.value && Date.parse(exp.value) > Date.now() + 60000) {
    return tok.value;
  }

  const res = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${id}&client_secret=${secret}&grant_type=client_credentials`,
    { method: "POST" },
  );
  if (!res.ok) return null;
  const body = await res.json();
  const token = String(body.access_token ?? "");
  if (!token) return null;
  const expiry = new Date(Date.now() + (Number(body.expires_in ?? 3600) * 1000)).toISOString();
  await supabase.from("config").upsert([
    { key: "igdb_token", value: token, description: "IGDB app token (auto)" },
    { key: "igdb_token_expiry", value: expiry, description: "IGDB token expiry (auto)" },
  ], { onConflict: "key" });
  return token;
}

// IGDB game_status enum → our flag (same ids as the old status enum)
const IGDB_STATUS_FLAG: Record<number, string> = {
  2: "alpha",
  3: "beta",
  4: "early-access",
};

Deno.serve(async (_req: Request) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: targets } = await supabase
    .from("games")
    .select("id, title, steam_app_id, flags, cover_url")
    .or("rawg_id.not.is.null,igdb_id.not.is.null")
    .or(`status_checked_at.is.null,status_checked_at.lt.${new Date(Date.now() - 7 * 86400000).toISOString()}`)
    .order("status_checked_at", { ascending: true, nullsFirst: true })
    .limit(50);
  if (!targets?.length) return json({ checked: 0, note: "catalog fully fresh" });

  const errors: string[] = [];

  // ---- IGDB: one batched name query for the whole set ----
  const statusByName = new Map<string, number>();
  const idByName = new Map<string, number>();
  const coverByName = new Map<string, string>();
  const token = await igdbToken(supabase);
  if (token) {
    try {
      const safeNames = targets
        .map((t) => String(t.title))
        .filter((n) => !n.includes('"'))
        .map((n) => `"${n}"`);
      if (safeNames.length) {
        const res = await fetch("https://api.igdb.com/v4/games", {
          method: "POST",
          headers: {
            "Client-ID": Deno.env.get("IGDB_CLIENT_ID")!,
            "Authorization": `Bearer ${token}`,
            "Accept": "application/json",
          },
          body: `fields id,name,game_status,cover.image_id; where name = (${safeNames.join(",")}); limit 500;`,
        });
        if (res.ok) {
          for (const g of await res.json()) {
            const key = String(g.name ?? "").toLowerCase();
            const st = typeof g.game_status === "number" ? g.game_status
              : (typeof g.game_status?.id === "number" ? g.game_status.id : null);
            if (!statusByName.has(key) && st !== null) {
              statusByName.set(key, st);
            }
            if (!idByName.has(key) && typeof g.id === "number") {
              idByName.set(key, g.id);
            }
            if (!coverByName.has(key) && g.cover?.image_id) {
              coverByName.set(
                key,
                `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg`,
              );
            }
          }
        } else {
          errors.push(`igdb ${res.status}`);
        }
      }
    } catch (e) {
      errors.push(`igdb: ${e}`);
    }
  } else {
    errors.push("igdb token unavailable");
  }

  // ---- per-game: merge flags, Steam demo check, cover backfill, write back ----
  let flagged = 0;
  let covered = 0;
  for (const t of targets) {
    const flags = new Set<string>(t.flags ?? []);
    const before = flags.size;
    const key = String(t.title).toLowerCase();

    const st = statusByName.get(key);
    if (st != null && IGDB_STATUS_FLAG[st]) flags.add(IGDB_STATUS_FLAG[st]);

    if (t.steam_app_id) {
      try {
        const res = await fetch(
          `https://store.steampowered.com/api/appdetails?appids=${t.steam_app_id}&filters=basic,demos`,
        );
        if (res.ok) {
          const body = await res.json();
          const entry = body?.[String(t.steam_app_id)];
          if (entry?.success && (entry.data?.demos?.length ?? 0) > 0) {
            flags.add("demo");
          }
        }
      } catch (_) { /* steam hiccups never stop the pass */ }
    }

    // deno-lint-ignore no-explicit-any
    const patch: any = {
      status_checked_at: new Date().toISOString(),
      flags: [...flags],
    };
    const igdbId = idByName.get(key);
    if (igdbId) patch.igdb_id = igdbId;
    if (!t.cover_url) {
      const cover = coverByName.get(key) ??
        (t.steam_app_id
          ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${t.steam_app_id}/header.jpg`
          : null);
      if (cover) { patch.cover_url = cover; covered++; }
    }
    await supabase.from("games").update(patch).eq("id", t.id);
    if (flags.size > before) flagged++;
  }

  return json({
    checked: targets.length,
    igdbMatches: statusByName.size + (idByName.size - statusByName.size),
    newlyFlagged: flagged,
    coversBackfilled: covered,
    errors,
  });
});
