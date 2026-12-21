-- Editions with no store link take their genres from the base game already in
-- the catalog ("Far Cry 6 Gold Edition" -> "Far Cry 6"). Writes only
-- game_genre_tags (source base_game); games.genres is never touched.
-- Undo: delete from game_genre_tags where source = 'base_game'.
create or replace function public.genre_title_key(t text, cut_edition boolean)
returns text language sql immutable set search_path = '' as $$
  select trim(case when cut_edition then regexp_replace(' ' || k || ' ',
      ' (digital deluxe|super deluxe|deluxe|gold|ultimate|complete|definitive|premium|special|legendary|game of the year|goty|anniversary|standard|elite|palace|ragnarok|ragnark|galactic|karakuri|voidfarer|digital|originals|enhanced)( .*)?$', '')
    else k end)
  from (select trim(regexp_replace(
           regexp_replace(lower(replace(replace(replace(replace(coalesce(t,''), '''', ''), '’', ''), '™', ''), '®', '')),
                          '\((epic|ubisoft|steam)\)', ' ', 'g'),
           '[^a-z0-9]+', ' ', 'g')) k) s;
$$;

create or replace function public.inherit_base_game_genres()
returns int language plpgsql set search_path = '' as $$
declare n int;
begin
  with empty as (
    select g.id, public.genre_title_key(g.title, true) base_key
    from public.games g
    where cardinality(g.main_genres) = 0 and cardinality(g.subgenres) = 0
  ),
  bases as (
    select e.id, b.id base_id,
           count(*) over (partition by e.id) n
    from empty e
    join public.games b on public.genre_title_key(b.title, false) = e.base_key
     and b.id <> e.id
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
revoke execute on function public.inherit_base_game_genres() from public, anon, authenticated;

select public.inherit_base_game_genres();
select cron.schedule('inherit-base-game-genres', '40 * * * *', $$select public.inherit_base_game_genres();$$);
