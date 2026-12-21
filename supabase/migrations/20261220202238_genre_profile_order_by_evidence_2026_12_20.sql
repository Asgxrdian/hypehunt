-- open world is a structure, not a genre: racing and RPG games are open world too.
delete from public.genre_links where sub_slug = 'open-world';

-- Order each list by how many sources agree (strongest first), then catalog order,
-- so the app can show the first two or three as the game's headline genres.
create or replace function public.derive_genre_profile(p_genres text[], p_game uuid,
  out main_genres text[], out subgenres text[], out close_genres text[])
language sql stable set search_path = '' as $$
  with ev as (
    select x.s, count(distinct x.src) n, max(x.w) w
    from (
      select unnest(coalesce(p_genres, '{}')) s, 'catalog' src, 1.0::real w
      union all
      select t.slug, t.source, coalesce(t.weight, 1.0) from public.game_genre_tags t where t.game_id = p_game
    ) x
    join public.genre_catalog c on c.slug = x.s
    group by x.s
  ),
  mains as (select e.* , c.sort_order from ev e join public.genre_catalog c on c.slug = e.s and c.kind = 'main'),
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
    coalesce((select array_agg(s order by n desc, sort_order) from implied), '{}');
$$;
update public.games g
   set main_genres = d.main_genres, subgenres = d.subgenres, close_genres = d.close_genres
  from public.games g2 cross join lateral public.derive_genre_profile(g2.genres, g2.id) d
 where g.id = g2.id;
