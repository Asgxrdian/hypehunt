-- Genre taxonomy: main genres players browse + subgenres linked to them.
-- Additive only: games.genres is untouched (refresh-catalog rewrites it daily).
create table public.genre_catalog (
  slug text primary key,
  label text not null,
  kind text not null check (kind in ('main','sub')),
  sort_order int not null default 100,
  blurb text
);
create table public.genre_links (      -- subgenre -> main genre(s) it belongs to
  sub_slug text not null references public.genre_catalog(slug) on delete cascade,
  main_slug text not null references public.genre_catalog(slug) on delete cascade,
  primary key (sub_slug, main_slug)
);
create table public.genre_related (    -- close cousins, stored both directions
  a text not null references public.genre_catalog(slug) on delete cascade,
  b text not null references public.genre_catalog(slug) on delete cascade,
  primary key (a, b)
);
create table public.game_genre_tags (  -- extra genre/subgenre evidence per game
  game_id uuid not null references public.games(id) on delete cascade,
  slug text not null references public.genre_catalog(slug) on delete cascade,
  source text not null,                -- steamspy | igdb
  weight real,
  added_at timestamptz not null default now(),
  primary key (game_id, slug, source)
);
create index game_genre_tags_slug_idx on public.game_genre_tags(slug);
create table public.game_genre_sync (
  game_id uuid primary key references public.games(id) on delete cascade,
  checked_at timestamptz not null default now(),
  sources text[] not null default '{}',
  note text
);

alter table public.games
  add column main_genres text[] not null default '{}',   -- direct main genres
  add column subgenres text[] not null default '{}',     -- subgenres / styles
  add column close_genres text[] not null default '{}';  -- main genres implied only by a subgenre
create index games_genre_profile_idx on public.games using gin ((main_genres || subgenres || close_genres));

alter table public.genre_catalog enable row level security;
alter table public.genre_links enable row level security;
alter table public.genre_related enable row level security;
alter table public.game_genre_tags enable row level security;
alter table public.game_genre_sync enable row level security;
create policy "genre catalog readable" on public.genre_catalog for select to anon, authenticated using (true);
create policy "genre links readable" on public.genre_links for select to anon, authenticated using (true);
create policy "genre related readable" on public.genre_related for select to anon, authenticated using (true);
create policy "game genre tags readable" on public.game_genre_tags for select to authenticated using (true);

insert into public.genre_catalog (slug, label, kind, sort_order, blurb) values
 ('action','Action','main',10,null),
 ('adventure','Adventure','main',20,null),
 ('role-playing-games-rpg','RPG','main',30,null),
 ('shooter','Shooter','main',40,null),
 ('platformer','Platformer','main',50,null),
 ('fighting','Fighting','main',60,null),
 ('strategy','Strategy','main',70,null),
 ('simulation','Simulation','main',80,null),
 ('puzzle','Puzzle','main',90,null),
 ('horror','Horror','main',100,null),
 ('survival','Survival','main',110,null),
 ('racing','Racing','main',120,null),
 ('sports','Sports','main',130,null),
 ('arcade','Arcade','main',140,null),
 ('casual','Casual','main',150,null),
 ('family','Family','main',160,null),
 ('card','Card','main',170,null),
 ('board-games','Board Games','main',180,null),
 ('massively-multiplayer','MMO','main',190,null),
 ('educational','Educational','main',200,null),
 ('indie','Indie','main',210,'Made by an independent studio; a label, not a style of play'),
 ('souls-like','Soulslike','sub',300,'Tough, deliberate action RPG combat in the style of Dark Souls'),
 ('action-rpg','Action RPG','sub',301,null),
 ('jrpg','JRPG','sub',302,null),
 ('tactical-rpg','Tactical RPG','sub',303,null),
 ('dungeon-crawler','Dungeon Crawler','sub',304,null),
 ('mmorpg','MMORPG','sub',305,null),
 ('open-world','Open World','sub',310,'A large world you can roam freely; not the same as sandbox'),
 ('sandbox','Sandbox','sub',311,'Build, shape or change the world your own way; not the same as open world'),
 ('story-rich','Story Rich','sub',312,null),
 ('metroidvania','Metroidvania','sub',320,null),
 ('2d-platformer','2D Platformer','sub',321,null),
 ('3d-platformer','3D Platformer','sub',322,null),
 ('puzzle-platformer','Puzzle Platformer','sub',323,null),
 ('roguelike','Roguelike','sub',330,null),
 ('roguelite','Roguelite','sub',331,null),
 ('hack-and-slash','Hack and Slash','sub',340,null),
 ('beat-em-up','Beat ''em Up','sub',341,null),
 ('stealth','Stealth','sub',342,null),
 ('immersive-sim','Immersive Sim','sub',343,null),
 ('survival-horror','Survival Horror','sub',350,null),
 ('psychological-horror','Psychological Horror','sub',351,null),
 ('base-building','Base Building','sub',352,null),
 ('fps','First-Person Shooter','sub',360,null),
 ('third-person-shooter','Third-Person Shooter','sub',361,null),
 ('hero-shooter','Hero Shooter','sub',362,null),
 ('looter-shooter','Looter Shooter','sub',363,null),
 ('extraction-shooter','Extraction Shooter','sub',364,null),
 ('battle-royale','Battle Royale','sub',365,null),
 ('shmup','Shoot ''em Up','sub',366,null),
 ('run-and-gun','Run and Gun','sub',367,null),
 ('rts','Real-Time Strategy','sub',370,null),
 ('turn-based-strategy','Turn-Based Strategy','sub',371,null),
 ('grand-strategy','Grand Strategy','sub',372,null),
 ('4x','4X','sub',373,null),
 ('tower-defense','Tower Defense','sub',374,null),
 ('moba','MOBA','sub',375,null),
 ('city-builder','City Builder','sub',380,null),
 ('colony-sim','Colony Sim','sub',381,null),
 ('management','Management','sub',382,null),
 ('automation','Automation','sub',383,null),
 ('life-sim','Life Sim','sub',384,null),
 ('farming-sim','Farming Sim','sub',385,null),
 ('deckbuilder','Deckbuilder','sub',390,null),
 ('visual-novel','Visual Novel','sub',391,null),
 ('point-and-click','Point and Click','sub',392,null),
 ('party','Party','sub',393,null),
 ('rhythm','Rhythm','sub',394,null),
 ('sim-racing','Sim Racing','sub',395,null),
 ('platform-fighter','Platform Fighter','sub',396,null);

insert into public.genre_links (sub_slug, main_slug) values
 ('souls-like','action'),('souls-like','role-playing-games-rpg'),
 ('action-rpg','action'),('action-rpg','role-playing-games-rpg'),
 ('jrpg','role-playing-games-rpg'),
 ('tactical-rpg','role-playing-games-rpg'),('tactical-rpg','strategy'),
 ('dungeon-crawler','role-playing-games-rpg'),
 ('mmorpg','role-playing-games-rpg'),('mmorpg','massively-multiplayer'),
 ('open-world','adventure'),
 ('sandbox','simulation'),
 ('story-rich','adventure'),
 ('metroidvania','platformer'),('metroidvania','action'),('metroidvania','adventure'),
 ('2d-platformer','platformer'),('3d-platformer','platformer'),
 ('puzzle-platformer','platformer'),('puzzle-platformer','puzzle'),
 ('hack-and-slash','action'),('beat-em-up','action'),('stealth','action'),
 ('immersive-sim','action'),('immersive-sim','adventure'),
 ('survival-horror','horror'),('psychological-horror','horror'),
 ('base-building','simulation'),
 ('fps','shooter'),('third-person-shooter','shooter'),('hero-shooter','shooter'),
 ('looter-shooter','shooter'),('looter-shooter','role-playing-games-rpg'),
 ('extraction-shooter','shooter'),('battle-royale','shooter'),
 ('shmup','shooter'),('shmup','arcade'),
 ('run-and-gun','shooter'),('run-and-gun','platformer'),
 ('rts','strategy'),('turn-based-strategy','strategy'),('grand-strategy','strategy'),
 ('4x','strategy'),('tower-defense','strategy'),('moba','strategy'),
 ('city-builder','simulation'),('city-builder','strategy'),
 ('colony-sim','simulation'),('colony-sim','strategy'),
 ('management','simulation'),
 ('automation','simulation'),('automation','strategy'),
 ('life-sim','simulation'),('life-sim','casual'),
 ('farming-sim','simulation'),('farming-sim','casual'),
 ('deckbuilder','card'),('deckbuilder','strategy'),
 ('visual-novel','adventure'),
 ('point-and-click','adventure'),('point-and-click','puzzle'),
 ('party','casual'),('rhythm','casual'),
 ('sim-racing','racing'),('sim-racing','simulation'),
 ('platform-fighter','fighting');
-- roguelike / roguelite have no fixed parent: Hades is action, Slay the Spire is strategy.

insert into public.genre_related (a, b)
select a, b from (values
 ('roguelike','roguelite'),('souls-like','action-rpg'),
 ('life-sim','farming-sim'),('city-builder','colony-sim'),
 ('survival-horror','psychological-horror')) v(a,b)
union all
select b, a from (values
 ('roguelike','roguelite'),('souls-like','action-rpg'),
 ('life-sim','farming-sim'),('city-builder','colony-sim'),
 ('survival-horror','psychological-horror')) v(a,b);
-- open-world and sandbox are deliberately NOT related.

-- Derivation: genres (from the catalog jobs) + extra tags -> main / sub / close.
create or replace function public.derive_genre_profile(p_genres text[], p_game uuid,
  out main_genres text[], out subgenres text[], out close_genres text[])
language sql stable set search_path = '' as $$
  with allslugs as (
    select distinct s from (
      select unnest(coalesce(p_genres, '{}')) s
      union all
      select t.slug from public.game_genre_tags t where t.game_id = p_game
    ) x
    join public.genre_catalog c on c.slug = x.s
  ),
  mains as (select s from allslugs a join public.genre_catalog c on c.slug = a.s and c.kind = 'main'),
  subs as (select s from allslugs a join public.genre_catalog c on c.slug = a.s and c.kind = 'sub'),
  implied as (select distinct l.main_slug s from subs join public.genre_links l on l.sub_slug = subs.s)
  select
    coalesce((select array_agg(m.s order by c.sort_order) from mains m join public.genre_catalog c on c.slug = m.s), '{}'),
    coalesce((select array_agg(b.s order by c.sort_order) from subs b join public.genre_catalog c on c.slug = b.s), '{}'),
    coalesce((select array_agg(i.s order by c.sort_order) from implied i join public.genre_catalog c on c.slug = i.s
              where i.s not in (select s from mains)), '{}');
$$;

create or replace function public.games_set_genre_profile()
returns trigger language plpgsql set search_path = '' as $$
begin
  select d.main_genres, d.subgenres, d.close_genres
    into new.main_genres, new.subgenres, new.close_genres
  from public.derive_genre_profile(new.genres, new.id) d;
  return new;
end $$;

create trigger games_genre_profile
  before insert or update of genres on public.games
  for each row execute function public.games_set_genre_profile();

create or replace function public.refresh_genre_profiles(p_ids uuid[])
returns void language sql set search_path = '' as $$
  update public.games g
     set main_genres = d.main_genres, subgenres = d.subgenres, close_genres = d.close_genres
    from public.games g2
    cross join lateral public.derive_genre_profile(g2.genres, g2.id) d
   where g.id = g2.id and g.id = any(p_ids)
     and (g.main_genres, g.subgenres, g.close_genres) is distinct from (d.main_genres, d.subgenres, d.close_genres);
$$;

create or replace function public.game_genre_tags_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_genre_profiles(array(select distinct game_id from old_rows));
  else
    perform public.refresh_genre_profiles(array(select distinct game_id from new_rows));
  end if;
  return null;
end $$;
create trigger game_genre_tags_ins after insert on public.game_genre_tags
  referencing new table as new_rows for each statement execute function public.game_genre_tags_changed();
create trigger game_genre_tags_del after delete on public.game_genre_tags
  referencing old table as old_rows for each statement execute function public.game_genre_tags_changed();

revoke execute on function public.refresh_genre_profiles(uuid[]) from public, anon, authenticated;
revoke execute on function public.games_set_genre_profile() from public, anon, authenticated;
revoke execute on function public.game_genre_tags_changed() from public, anon, authenticated;

-- Fill the new columns for every existing game.
select public.refresh_genre_profiles(array(select id from public.games));
