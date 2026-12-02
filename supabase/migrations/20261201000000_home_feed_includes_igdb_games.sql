-- home_feed v2: games ingested via IGDB (rawg_id null, igdb_id set) belong
-- on the feed too — the rawg_id-only gate hid them (verified case: GTA VI).
create or replace function public.home_feed(section text, page_size integer default 40, page_offset integer default 0)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  g text[] := '{}';
  p text[] := '{}';
  reg text := 'US';
  lim int := greatest(1, least(coalesce(page_size, 40), 60));
  off int := greatest(0, coalesce(page_offset, 0));
  result jsonb;
begin
  if uid is null then
    raise exception 'home_feed requires an authenticated user';
  end if;

  select coalesce(favorite_genres, '{}'), coalesce(favorite_platforms, '{}'),
         coalesce(region, 'US')
    into g, p, reg
  from user_preferences where user_id = uid;
  g := coalesce(g, '{}'); p := coalesce(p, '{}'); reg := coalesce(reg, 'US');

  if section = 'new' then
    select coalesce(jsonb_agg(item), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'platforms', gm.platforms, 'metacritic', gm.metacritic,
        'best_price', pr.amount, 'currency', pr.currency, 'flags', gm.flags,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1)
      ) as item
      from games gm
      left join game_prices pr on pr.game_id = gm.id and pr.region = reg
      where gm.release_date between current_date - 120 and current_date
        and (gm.rawg_id is not null or gm.igdb_id is not null)
        and (cardinality(g) = 0 or gm.genres && g)
      order by
        gm.release_date desc nulls last,
        cardinality(array(select unnest(gm.genres) intersect select unnest(g))) * 2
        + cardinality(array(select unnest(gm.platforms) intersect select unnest(p))) desc,
        gm.metacritic desc nulls last
      limit lim offset off
    ) q;

  elsif section = 'upcoming' then
    select coalesce(jsonb_agg(item), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'platforms', gm.platforms, 'metacritic', gm.metacritic,
        'best_price', pr.amount, 'currency', pr.currency, 'flags', gm.flags,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1)
      ) as item
      from games gm
      left join game_prices pr on pr.game_id = gm.id and pr.region = reg
      where gm.release_date > current_date
        and gm.release_date <= current_date + 365
        and (gm.rawg_id is not null or gm.igdb_id is not null)
        and (cardinality(g) = 0 or gm.genres && g)
      order by
        gm.release_date asc,
        cardinality(array(select unnest(gm.genres) intersect select unnest(p))) desc
      limit lim offset off
    ) q;

  elsif section = 'deals' then
    select coalesce(jsonb_agg(item), '[]'::jsonb) into result from (
      select jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'platforms', gm.platforms, 'metacritic', gm.metacritic,
        'best_price', pr.amount, 'currency', pr.currency, 'flags', gm.flags,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1),
        'deal_id', d.id, 'price', d.price, 'retail_price', d.retail_price,
        'discount_pct', d.discount_pct, 'deal_url', d.deal_url,
        'store_name', s.name, 'store_icon_url', s.icon_url,
        'prices_updated_at', d.fetched_at
      ) as item
      from deals d
      join games gm on gm.id = d.game_id
      join stores s on s.id = d.store_id
      left join game_prices pr on pr.game_id = gm.id and pr.region = reg
      where d.fetched_at > now() - interval '24 hours'
      order by
        cardinality(array(select unnest(gm.genres) intersect select unnest(g))) * 2
        + cardinality(array(select unnest(gm.platforms) intersect select unnest(p))) desc,
        d.discount_pct desc,
        d.price asc
      limit lim offset off
    ) q;

  else
    raise exception 'unknown section %, expected new|upcoming|deals', section;
  end if;

  return result;
end;
$function$;
