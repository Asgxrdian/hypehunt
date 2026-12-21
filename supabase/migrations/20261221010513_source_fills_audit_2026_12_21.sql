-- Audit + throttle tables for enrich-sources (extra free data sources).
-- Every value enrich-sources writes is logged here with the old value, so it can be undone.
create table if not exists public.source_fills (
  id bigserial primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  field text not null,
  source text not null,
  old_value jsonb,
  new_value jsonb,
  filled_at timestamptz not null default now()
);
create index if not exists source_fills_game_idx on public.source_fills(game_id);
create table if not exists public.source_checks (
  game_id uuid not null references public.games(id) on delete cascade,
  source text not null,
  checked_at timestamptz not null default now(),
  note text,
  primary key (game_id, source)
);
alter table public.source_fills enable row level security;
alter table public.source_checks enable row level security;
revoke all on public.source_fills, public.source_checks from anon, authenticated;
comment on table public.source_fills is 'enrich-sources audit log: old/new value per filled field. Undo = write old_value back.';
