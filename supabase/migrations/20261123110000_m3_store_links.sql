-- Real store page URLs per game (RAWG /games/{id}/stores + Steam-link
-- synthesis from steam_app_id). Applied live via Supabase MCP.
alter table public.games
  add column if not exists store_links jsonb not null default '[]'::jsonb;
-- One-time backfill: direct Steam links + pc platform for every game
-- with a known steam_app_id (ongoing synthesis lives in game-details v3).
