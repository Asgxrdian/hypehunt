-- prefs + their close cousins (roguelike -> roguelite, ...)
create or replace function public.expand_genre_prefs(p_prefs text[])
returns text[] language sql stable set search_path = '' as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select unnest(coalesce(p_prefs, '{}')) x
    union select r.b from public.genre_related r where r.a = any(coalesce(p_prefs, '{}'))
  ) s;
$$;

-- Why a game fits someone's picks: exact (has the genre) or close (via a subgenre).
create or replace function public.genre_match(p_main text[], p_sub text[], p_close text[], p_prefs text[])
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('kind','exact','reason',x,'via',null)
       from unnest(coalesce(p_prefs,'{}')) with ordinality u(x,o)
      where x = any(coalesce(p_main,'{}') || coalesce(p_sub,'{}')) order by o limit 1),
    (select jsonb_build_object('kind','close','reason',x,'via',
              (select l.sub_slug from public.genre_links l
                 join public.genre_catalog c on c.slug = l.sub_slug
                where l.main_slug = x and l.sub_slug = any(coalesce(p_sub,'{}'))
                order by c.sort_order limit 1))
       from unnest(coalesce(p_prefs,'{}')) with ordinality u(x,o)
      where x = any(coalesce(p_close,'{}')) order by o limit 1),
    (select jsonb_build_object('kind','close','reason',x,'via',r.b)
       from unnest(coalesce(p_prefs,'{}')) with ordinality u(x,o)
       join public.genre_related r on r.a = x
      where r.b = any(coalesce(p_sub,'{}')) order by o limit 1)
  );
$$;

-- Ranking weight: 2 per exact pick, 1 per close pick.
create or replace function public.genre_match_score(p_main text[], p_sub text[], p_close text[], p_prefs text[])
returns int language sql stable set search_path = '' as $$
  select coalesce(sum(case
           when x = any(coalesce(p_main,'{}') || coalesce(p_sub,'{}')) then 2
           when x = any(coalesce(p_close,'{}')) then 1
           when exists (select 1 from public.genre_related r where r.a = x and r.b = any(coalesce(p_sub,'{}'))) then 1
           else 0 end), 0)::int
  from unnest(coalesce(p_prefs,'{}')) x;
$$;

create or replace function public.home_feed(section text, page_size integer default 40, page_offset integer default 0)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  uid uuid := auth.uid();
  g text[] := '{}';
  gx text[] := '{}';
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
  gx := expand_genre_prefs(g);

  if section in ('new', 'upcoming') then
    select coalesce(jsonb_agg(item order by ord), '[]'::jsonb) into result from (
      select row_number() over (order by
               case when section = 'new' then gm.release_date end desc nulls last,
               case when section = 'upcoming' then gm.release_date end asc nulls last,
               genre_match_score(gm.main_genres, gm.subgenres, gm.close_genres, g) * 2
               + cardinality(array(select unnest(gm.platforms) intersect select unnest(p))) desc,
               gm.metacritic desc nulls last) as ord,
        jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'main_genres', gm.main_genres, 'subgenres', gm.subgenres, 'close_genres', gm.close_genres,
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
        'reason', m->>'reason', 'match_kind', m->>'kind', 'match_via', m->>'via'
      ) as item
      from games gm
      cross join lateral (select genre_match(gm.main_genres, gm.subgenres, gm.close_genres, g) m) mm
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
      where (
              (section = 'new' and gm.release_date between current_date - 120 and current_date)
           or (section = 'upcoming' and gm.release_date > current_date and gm.release_date <= current_date + 365)
            )
        and (gm.rawg_id is not null or gm.igdb_id is not null)
        and (cardinality(g) = 0
             or (gm.genres && g)
             or ((gm.main_genres || gm.subgenres || gm.close_genres) && gx))
      order by 1
      limit lim offset off
    ) q;

  elsif section = 'deals' then
    select coalesce(jsonb_agg(item order by ord), '[]'::jsonb) into result from (
      select row_number() over (order by
               genre_match_score(gm.main_genres, gm.subgenres, gm.close_genres, g) * 2
               + cardinality(array(select unnest(gm.platforms) intersect select unnest(p))) desc,
               d.discount_pct desc,
               d.price asc) as ord,
        jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'genres', gm.genres,
        'main_genres', gm.main_genres, 'subgenres', gm.subgenres, 'close_genres', gm.close_genres,
        'platforms', gm.platforms, 'metacritic', gm.metacritic,
        'best_price', pr.amount, 'currency', pr.currency, 'flags', gm.flags,
        'reason', m->>'reason', 'match_kind', m->>'kind', 'match_via', m->>'via',
        'deal_id', d.id, 'price', d.price, 'retail_price', d.retail_price,
        'discount_pct', d.discount_pct, 'deal_url', d.deal_url,
        'store_name', s.name, 'store_icon_url', s.icon_url,
        'prices_updated_at', d.fetched_at
      ) as item
      from deals d
      join games gm on gm.id = d.game_id
      join stores s on s.id = d.store_id
      cross join lateral (select genre_match(gm.main_genres, gm.subgenres, gm.close_genres, g) m) mm
      left join game_prices pr on pr.game_id = gm.id and pr.region = reg
      where d.fetched_at > now() - interval '24 hours'
      order by 1
      limit lim offset off
    ) q;

  else
    raise exception 'unknown section %, expected new|upcoming|deals', section;
  end if;

  return result;
end;
$function$;

-- Browse one genre or subgenre: exact matches first, then close ones, each labelled.
create or replace function public.browse_genre(genre text, page_size integer default 40, page_offset integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with gx as (select public.expand_genre_prefs(array[genre]) v)
  select coalesce(jsonb_agg(item order by ord), '[]'::jsonb) from (
    select row_number() over (order by
             (m->>'kind' = 'exact') desc,
             gm.metacritic desc nulls last,
             gm.release_date desc nulls last) ord,
      jsonb_build_object(
        'game_id', gm.id, 'title', gm.title, 'cover_url', gm.cover_url,
        'release_date', gm.release_date, 'platforms', gm.platforms,
        'metacritic', gm.metacritic, 'best_price', gm.best_price, 'flags', gm.flags,
        'main_genres', gm.main_genres, 'subgenres', gm.subgenres, 'close_genres', gm.close_genres,
        'match_kind', m->>'kind', 'match_via', m->>'via') item
    from public.games gm
    cross join gx
    cross join lateral (select public.genre_match(gm.main_genres, gm.subgenres, gm.close_genres, array[genre]) m) mm
    where (gm.main_genres || gm.subgenres || gm.close_genres) && gx.v
      and m is not null
    order by 1
    limit greatest(1, least(coalesce(page_size, 40), 60)) offset greatest(0, coalesce(page_offset, 0))
  ) q;
$$;
revoke execute on function public.browse_genre(text, integer, integer) from public, anon;
grant execute on function public.browse_genre(text, integer, integer) to authenticated;
