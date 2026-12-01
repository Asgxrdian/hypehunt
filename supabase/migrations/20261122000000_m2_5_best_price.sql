-- M2.5: games.best_price (verified CheapShark cheapest, PC) + surfaced
-- in home_feed on all three sections. Applied live via Supabase MCP.
-- Full home_feed body lives in the applied migration history; columns:
alter table public.games
  add column if not exists best_price numeric(10,2) check (best_price >= 0),
  add column if not exists best_price_checked_at timestamptz;
-- home_feed(section) recreated to include 'best_price' in each card.
