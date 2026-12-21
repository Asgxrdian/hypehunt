-- Deals feed: one row per game — its cheapest live deal. A game sold in
-- many stores is not many deals; the game page lists every store.
-- (Editions/DLC are separate catalog rows and keep their own listing.)
create table if not exists ops_backup.function_defs (name text, saved_at timestamptz default now(), def text);
insert into ops_backup.function_defs(name, def)
  select 'home_feed', pg_get_functiondef('public.home_feed(text,integer,integer)'::regprocedure);
do $$
declare d text; f text := 'from deals d';
begin
  d := pg_get_functiondef('public.home_feed(text,integer,integer)'::regprocedure);
  if (length(d) - length(replace(d, f, ''))) / length(f) <> 1 then
    raise exception 'deals FROM clause count changed';
  end if;
  d := replace(d, f,
    'from (select distinct on (dd.game_id) dd.* from deals dd where dd.fetched_at > now() - interval ''24 hours'' order by dd.game_id, dd.price asc) d');
  execute d;
end $$;
