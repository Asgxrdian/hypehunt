-- STANDING RULE (Cody): every game shows its real cover art.
-- RAWG's background_image is usually a screenshot, and the daily catalog
-- refresh rewrites cover_url from it - so at the DB gate: a real cover
-- (Steam capsule, IGDB cover, anything non-RAWG) is never replaced by a
-- RAWG image, and a cover is never wiped to null (v1 rule kept).
create or replace function public.keep_existing_cover()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.cover_url is null or new.cover_url = '') and old.cover_url is not null and old.cover_url <> '' then
    new.cover_url := old.cover_url;
  elsif new.cover_url like '%media.rawg.io%'
        and old.cover_url is not null and old.cover_url <> ''
        and old.cover_url not like '%media.rawg.io%' then
    new.cover_url := old.cover_url;
  end if;
  return new;
end $$;

-- Companion: any game that has (or gains) a Steam id while wearing a RAWG
-- screenshot is upgraded to Steam's real capsule art automatically,
-- forever. Runs AFTER games_keep_existing_cover (alphabetical trigger
-- order), so the keep-rule settles first.
create or replace function public.prefer_real_cover()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.steam_app_id is not null
     and (new.cover_url is null or new.cover_url = '' or new.cover_url like '%media.rawg.io%') then
    new.cover_url := 'https://cdn.cloudflare.steamstatic.com/steam/apps/' || new.steam_app_id || '/header.jpg';
  end if;
  return new;
end $$;
revoke execute on function public.prefer_real_cover() from public, anon, authenticated;
drop trigger if exists games_prefer_real_cover on public.games;
create trigger games_prefer_real_cover before insert or update on public.games
  for each row execute function public.prefer_real_cover();

-- One-time cleanups run alongside this migration (2026-12-21):
--   * 243 games with a Steam id swapped from RAWG screenshots to Steam
--     capsule art in bulk; 17 more fixed via IGDB covers / CheapShark.
--   * Sanitarium Enhanced's bogus FREE cleared (pre-v9 $0; the daily
--     price pass now re-fetches its real price).
