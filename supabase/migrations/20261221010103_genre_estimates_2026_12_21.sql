-- Estimated genres for games with no real genre data yet (just announced,
-- demos, packs). Stored as game_genre_tags source 'estimated'; they count only
-- while a game has no real evidence, so real Steam/IGDB/catalog genres replace
-- them automatically. games.genres_estimated tells the app to label them.
-- Undo: unschedule 'estimate-genres', delete from game_genre_tags where source='estimated',
-- drop table game_genre_estimates, restore derive_genre_profile from
-- migration genre_profile_order_by_evidence_2026_12_20, drop column genres_estimated.
alter table public.games add column genres_estimated boolean not null default false;

create table public.game_genre_estimates (
  game_id uuid primary key references public.games(id) on delete cascade,
  method text not null,          -- igdb_listing | base_game | series | catalog_series | description | none
  basis text,                    -- e.g. the series or base game name, for the label
  estimated_at timestamptz not null default now()
);
alter table public.game_genre_estimates enable row level security;
create policy "genre estimates readable" on public.game_genre_estimates for select to authenticated using (true);

drop function if exists public.derive_genre_profile(text[], uuid);
create function public.derive_genre_profile(p_genres text[], p_game uuid,
  out main_genres text[], out subgenres text[], out close_genres text[], out estimated boolean)
language sql stable set search_path = '' as $$
  with raw as (
    select unnest(coalesce(p_genres, '{}')) s, 'catalog' src, 1.0::real w
    union all
    select t.slug, t.source, coalesce(t.weight, 1.0) from public.game_genre_tags t where t.game_id = p_game
  ),
  known as (select r.* from raw r join public.genre_catalog c on c.slug = r.s),
  real_ev as (select exists (select 1 from known where src <> 'estimated') v),
  ev as (
    select k.s, count(distinct k.src) n, max(k.w) w
    from known k, real_ev
    where k.src <> 'estimated' or not real_ev.v
    group by k.s
  ),
  mains as (select e.*, c.sort_order from ev e join public.genre_catalog c on c.slug = e.s and c.kind = 'main'),
  subs as (select e.*, c.sort_order from ev e join public.genre_catalog c on c.slug = e.s and c.kind = 'sub'),
  implied as (
    select l.main_slug s, max(subs.n) n, min(c.sort_order) sort_order
    from subs join public.genre_links l on l.sub_slug = subs.s
    join public.genre_catalog c on c.slug = l.main_slug
    where l.main_slug not in (select s from mains)
    group by l.main_slug)
  select
    coalesce((select array_agg(s order by n desc, w desc, sort_order) from mains), '{}'),
    coalesce((select array_agg(s order by n desc, w desc, sort_order) from subs), '{}'),
    coalesce((select array_agg(s order by n desc, sort_order) from implied), '{}'),
    (not (select v from real_ev)) and exists (select 1 from ev);
$$;

create or replace function public.games_set_genre_profile()
returns trigger language plpgsql set search_path = '' as $$
begin
  select d.main_genres, d.subgenres, d.close_genres, d.estimated
    into new.main_genres, new.subgenres, new.close_genres, new.genres_estimated
  from public.derive_genre_profile(new.genres, new.id) d;
  return new;
end $$;

create or replace function public.refresh_genre_profiles(p_ids uuid[])
returns void language sql set search_path = '' as $$
  update public.games g
     set main_genres = d.main_genres, subgenres = d.subgenres, close_genres = d.close_genres,
         genres_estimated = d.estimated
    from public.games g2
    cross join lateral public.derive_genre_profile(g2.genres, g2.id) d
   where g.id = g2.id and g.id = any(p_ids)
     and (g.main_genres, g.subgenres, g.close_genres, g.genres_estimated)
         is distinct from (d.main_genres, d.subgenres, d.close_genres, d.estimated);
$$;

-- Editions copy only real genres from their base game.
create or replace function public.inherit_base_game_genres()
returns int language plpgsql set search_path = '' as $$
declare n int;
begin
  with empty as (
    select g.id, public.genre_title_key(g.title, true) base_key
    from public.games g
    where (cardinality(g.main_genres) = 0 and cardinality(g.subgenres) = 0) or g.genres_estimated
  ),
  bases as (
    select e.id, b.id base_id, count(*) over (partition by e.id) n
    from empty e
    join public.games b on public.genre_title_key(b.title, false) = e.base_key
     and b.id <> e.id and not b.genres_estimated
     and cardinality(b.main_genres) + cardinality(b.subgenres) > 0
    where e.base_key <> ''
  ),
  rows as (
    select x.id game_id, s slug
    from bases x join public.games b on b.id = x.base_id
    cross join lateral unnest(b.main_genres || b.subgenres) s
    where x.n = 1
  )
  insert into public.game_genre_tags (game_id, slug, source, weight)
  select distinct game_id, slug, 'base_game', null::real from rows
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Genres shared by games in the catalog whose title starts with a series name.
create or replace function public.genre_series_profile(p_key text)
returns table (slug text, share real, games int)
language sql stable set search_path = '' as $$
  with s as (
    select g.main_genres || g.subgenres sl
    from public.games g
    where not g.genres_estimated
      and cardinality(g.main_genres) + cardinality(g.subgenres) > 0
      and length(coalesce(p_key, '')) >= 4
      and (public.genre_title_key(g.title, false) = p_key
           or public.genre_title_key(g.title, false) like p_key || ' %')
  )
  select x, (count(*)::real / (select count(*) from s)), (select count(*) from s)::int
  from s, unnest(s.sl) x group by x;
$$;

create or replace function public.genre_estimate_targets(p_limit int default 40)
returns table (id uuid, title text, igdb_id bigint, description text)
language sql stable set search_path = '' as $$
  select g.id, g.title, g.igdb_id, g.description
  from public.games g
  join public.game_genre_sync s on s.game_id = g.id          -- real lookups ran first
  left join public.game_genre_estimates e on e.game_id = g.id
  where ((cardinality(g.main_genres) = 0 and cardinality(g.subgenres) = 0) or g.genres_estimated)
    and (e.game_id is null or e.estimated_at < now() - interval '7 days')
  order by (e.game_id is null) desc, g.created_at desc
  limit greatest(1, least(coalesce(p_limit, 40), 80));
$$;

revoke execute on function public.genre_series_profile(text) from public, anon, authenticated;
revoke execute on function public.genre_estimate_targets(int) from public, anon, authenticated;
revoke execute on function public.inherit_base_game_genres() from public, anon, authenticated;
revoke execute on function public.refresh_genre_profiles(uuid[]) from public, anon, authenticated;
grant execute on function public.genre_series_profile(text) to service_role;
grant execute on function public.genre_estimate_targets(int) to service_role;

-- Feed + browse: pass the estimated flag through so the app can label it.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.home_feed(text,integer,integer)'::regprocedure);
  d := replace(d, '''flags'', gm.flags,', '''flags'', gm.flags, ''genres_estimated'', gm.genres_estimated,');
  execute d;
  d := pg_get_functiondef('public.browse_genre(text,integer,integer)'::regprocedure);
  d := replace(d, '''flags'', gm.flags,', '''flags'', gm.flags, ''genres_estimated'', gm.genres_estimated,');
  execute d;
end $$;

select public.refresh_genre_profiles(array(select id from public.games));
