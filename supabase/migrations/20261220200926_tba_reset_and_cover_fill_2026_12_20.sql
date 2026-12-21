-- Backups (private schema, not exposed to the app API)
create schema if not exists ops_backup;
revoke all on schema ops_backup from public, anon, authenticated;
create table ops_backup.zero_prices_20261220 as
  select p.* from public.game_prices p join public.games g on g.id = p.game_id
  where p.amount = 0 and g.release_date > current_date;
create table ops_backup.zero_best_price_20261220 as
  select id, title, best_price, best_price_checked_at from public.games
  where best_price = 0 and release_date > current_date;

-- Unreleased games stored as $0 -> TBA (price job rechecks them first)
delete from public.game_prices p using public.games g
  where g.id = p.game_id and p.amount = 0 and g.release_date > current_date;
update public.games set best_price = null, best_price_checked_at = null
  where best_price = 0 and release_date > current_date;

-- Missing pictures: official Steam store art (via CheapShark, HyperHunt's deals source)
update public.games set cover_url = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/3115160/a41870d91ff8f8e27b95c9f8aec1b2bfc357f1e3/capsule_231x87.jpg?t=1797582596'
  where id = 'c49d801c-7ceb-4ee7-86ae-dee97149d86e' and cover_url is null;
update public.games set cover_url = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4150720/91de414170ea29202f38dbd457daa8616b779518/capsule_231x87.jpg?t=1797536596'
  where id = 'a1fc39cd-36f3-4d89-bb7b-947f642d2ab0' and cover_url is null;
update public.games set cover_url = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/4523120/5b3e97af23691a2ae8f4238c8a18939dde9a61a5/capsule_231x87.jpg?t=1795112316'
  where id = '4ced09e8-d3d7-49b1-b050-ffccc05c4584' and cover_url is null;

-- Keep a picture once a game has one: the daily catalog refresh writes
-- cover_url = null when RAWG has no image, which wiped backfilled art.
create or replace function public.keep_existing_cover()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.cover_url is null or new.cover_url = '') and old.cover_url is not null and old.cover_url <> '' then
    new.cover_url := old.cover_url;
  end if;
  return new;
end $$;
revoke execute on function public.keep_existing_cover() from public, anon, authenticated;
drop trigger if exists games_keep_existing_cover on public.games;
create trigger games_keep_existing_cover before update of cover_url on public.games
  for each row execute function public.keep_existing_cover();
