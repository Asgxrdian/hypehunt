-- M2: home feed RPC, identity-upsert index, scheduled refreshes (Bible §6)
-- NOTE: applied to the live project via Supabase MCP on 2026-11-21.
-- The live cron jobs embed the project's PUBLIC anon key as the bearer
-- (it ships in the app binary by design); in this repo copy it is the
-- placeholder <PROJECT_ANON_KEY> so key-shaped strings stay out of Git.

create extension if not exists pg_net with schema extensions;

-- CheapShark-created games upsert on their id. Full (not partial)
-- unique index: PostgREST upserts can't target partial indexes, and
-- NULLs are distinct in Postgres so RAWG-only rows are unaffected.
drop index if exists games_cheapshark_uidx;
create unique index games_cheapshark_uidx on public.games (cheapshark_game_id);

create index if not exists games_release_date_idx on public.games (release_date);

-- ============================================================
-- home_feed(section): ranked, personalized rows for the signed-in
-- user. Rule-based: genre match counts double, platform match counts
-- once; empty preferences degrade to a general notable feed, never an
-- empty screen. Each item carries a "reason" when a genre matched.
-- ============================================================
create or replace function public.home_feed(section text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  uid uuid := auth.uid();
  g text[] := '{}';
  p text[] := '{}';
  result jsonb;
begin
  if uid is null then
    raise exception 'home_feed requires an authenticated user';
  end if;

  select coalesce(favorite_genres, '{}'), coalesce(favorite_platforms, '{}')
    into g, p
  from user_preferences where user_id = uid;
  g := coalesce(g, '{}'); p := coalesce(p, '{}');

  if section = 'new' then
    select coalesce(jsonb_agg(item), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'platforms', gm.platforms, 'metacritic', gm.metacritic,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1)
      ) as item
      from games gm
      where gm.release_date between current_date - 90 and current_date
        and gm.rawg_id is not null
      order by
        cardinality(array(select unnest(gm.genres) intersect select unnest(g))) * 2
        + cardinality(array(select unnest(gm.platforms) intersect select unnest(p))) desc,
        gm.release_date desc nulls last,
        gm.metacritic desc nulls last
      limit 40
    ) q;

  elsif section = 'upcoming' then
    select coalesce(jsonb_agg(item), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'platforms', gm.platforms, 'metacritic', gm.metacritic,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1)
      ) as item
      from games gm
      where gm.release_date > current_date
        and gm.release_date <= current_date + 365
        and gm.rawg_id is not null
      order by
        cardinality(array(select unnest(gm.genres) intersect select unnest(g))) * 2
        + cardinality(array(select unnest(gm.platforms) intersect select unnest(p))) desc,
        gm.release_date asc
      limit 40
    ) q;

  elsif section = 'deals' then
    select coalesce(jsonb_agg(item), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'platforms', gm.platforms, 'metacritic', gm.metacritic,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1),
        'deal_id', d.id, 'price', d.price, 'retail_price', d.retail_price,
        'discount_pct', d.discount_pct, 'deal_url', d.deal_url,
        'store_name', s.name, 'store_icon_url', s.icon_url,
        'prices_updated_at', d.fetched_at
      ) as item
      from deals d
      join games gm on gm.id = d.game_id
      join stores s on s.id = d.store_id
      where d.fetched_at > now() - interval '24 hours'
      order by
        cardinality(array(select unnest(gm.genres) intersect select unnest(g))) * 2
        + cardinality(array(select unnest(gm.platforms) intersect select unnest(p))) desc,
        d.discount_pct desc,
        d.price asc
      limit 40
    ) q;

  else
    raise exception 'unknown section %, expected new|upcoming|deals', section;
  end if;

  return result;
end;
$fn$;

revoke all on function public.home_feed(text) from public, anon;
grant execute on function public.home_feed(text) to authenticated;

-- Scheduled refreshes via pg_cron -> pg_net -> edge functions.
do $$ begin perform cron.unschedule('refresh-catalog'); exception when others then null; end $$;
do $$ begin perform cron.unschedule('refresh-deals'); exception when others then null; end $$;

select cron.schedule('refresh-catalog', '17 9 * * *', $cmd$
  select net.http_post(
    url := 'https://ypykcfkmowgkmhrvgnhc.supabase.co/functions/v1/refresh-catalog',
    headers := jsonb_build_object(
      'Authorization', 'Bearer <PROJECT_ANON_KEY>',
      'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
$cmd$);

select cron.schedule('refresh-deals', '23 */6 * * *', $cmd$
  select net.http_post(
    url := 'https://ypykcfkmowgkmhrvgnhc.supabase.co/functions/v1/refresh-deals',
    headers := jsonb_build_object(
      'Authorization', 'Bearer <PROJECT_ANON_KEY>',
      'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
$cmd$);
