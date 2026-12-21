-- FX fallback for regional prices. HONESTY RULE, amended by founder decision
-- (2026-12-02): a converted price may be shown ONLY as a clearly-labeled
-- estimate ("~"), never presented as the store price. Real store price
-- always wins; estimate fills the gap; TBA only when we know nothing.
create table if not exists public.fx_rates (
  currency   text primary key,
  per_usd    numeric not null check (per_usd > 0),
  fetched_at timestamptz not null default now()
);
alter table public.fx_rates enable row level security;
create policy "fx_rates are readable by everyone"
  on public.fx_rates for select using (true);

-- What currency a user in each supported region expects to see.
-- AR/UA map to USD: Steam largely charges USD there, and ECB publishes
-- no ARS/UAH reference rate — an honest USD figure beats a made-up one.
create table if not exists public.region_currencies (
  region   text primary key,
  currency text not null
);
alter table public.region_currencies enable row level security;
create policy "region_currencies are readable by everyone"
  on public.region_currencies for select using (true);

insert into public.region_currencies (region, currency) values
  ('US','USD'), ('CA','CAD'), ('MX','MXN'), ('BR','BRL'), ('AR','USD'),
  ('GB','GBP'), ('DE','EUR'), ('FR','EUR'), ('ES','EUR'), ('IT','EUR'),
  ('NL','EUR'), ('PL','PLN'), ('SE','SEK'), ('NO','NOK'), ('TR','TRY'),
  ('UA','USD'), ('JP','JPY'), ('KR','KRW'), ('IN','INR'), ('AU','AUD'),
  ('NZ','NZD'), ('ZA','ZAR')
on conflict (region) do update set currency = excluded.currency;

-- USD anchors the table so joins always resolve. Live rates arrive via
-- the refresh-fx edge function (pg_cron, daily).
insert into public.fx_rates (currency, per_usd) values ('USD', 1)
on conflict (currency) do nothing;

-- home_feed v3.1: price per row resolves in this order —
--   1. real store price for the user's region (game_prices)
--   2. the real US price when the user IS in the US (cache or US row)
--   3. an FX-converted ESTIMATE of the US price (estimated=true, "~")
--   4. nothing (client shows TBA)
-- The estimate base is the real US price wherever it lives: the
-- games.best_price cache OR the US game_prices row (the Nintendo pass
-- writes rows without the cache; Ocarina of Time case).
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
        'best_price', coalesce(pr.amount,
                               case when reg = 'US' then coalesce(gm.best_price, usp.amount) end,
                               est.amount),
        'currency', case
                      when pr.amount is not null then pr.currency
                      when reg = 'US' and coalesce(gm.best_price, usp.amount) is not null then 'USD'
                      else coalesce(est.currency, 'USD')
                    end,
        'estimated', (pr.amount is null and reg <> 'US' and est.amount is not null),
        'flags', gm.flags,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1)
      ) as item
      from games gm
      left join game_prices pr on pr.game_id = gm.id and pr.region = reg
      left join game_prices usp on usp.game_id = gm.id and usp.region = 'US'
      left join lateral (
        select round(coalesce(gm.best_price, usp.amount) * fx.per_usd,
                     case when rc.currency in ('KRW','JPY') then 0 else 2 end) as amount,
               rc.currency
        from region_currencies rc
        join fx_rates fx on fx.currency = rc.currency
        where rc.region = reg and reg <> 'US'
          and coalesce(gm.best_price, usp.amount) is not null
      ) est on true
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
        'best_price', coalesce(pr.amount,
                               case when reg = 'US' then coalesce(gm.best_price, usp.amount) end,
                               est.amount),
        'currency', case
                      when pr.amount is not null then pr.currency
                      when reg = 'US' and coalesce(gm.best_price, usp.amount) is not null then 'USD'
                      else coalesce(est.currency, 'USD')
                    end,
        'estimated', (pr.amount is null and reg <> 'US' and est.amount is not null),
        'flags', gm.flags,
        'reason', (select x from unnest(gm.genres) x where x = any(g) limit 1)
      ) as item
      from games gm
      left join game_prices pr on pr.game_id = gm.id and pr.region = reg
      left join game_prices usp on usp.game_id = gm.id and usp.region = 'US'
      left join lateral (
        select round(coalesce(gm.best_price, usp.amount) * fx.per_usd,
                     case when rc.currency in ('KRW','JPY') then 0 else 2 end) as amount,
               rc.currency
        from region_currencies rc
        join fx_rates fx on fx.currency = rc.currency
        where rc.region = reg and reg <> 'US'
          and coalesce(gm.best_price, usp.amount) is not null
      ) est on true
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
