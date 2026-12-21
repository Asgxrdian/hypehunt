-- prefer_real_cover v2: never trade a WORKING image for a guessed URL.
-- Steam's legacy /steam/apps/<id>/header.jpg 404s for most new titles
-- (166+ broken covers traced to it), so the trigger now constructs it
-- only when the game has NO image at all (visible beats hidden; the
-- hourly verify-covers pass replaces it with Steam's authoritative
-- header_image / IGDB art within the hour either way, and also upgrades
-- RAWG screenshots to real art).
create or replace function public.prefer_real_cover()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.steam_app_id is not null and (new.cover_url is null or new.cover_url = '') then
    new.cover_url := 'https://cdn.cloudflare.steamstatic.com/steam/apps/' || new.steam_app_id || '/header.jpg';
  end if;
  return new;
end $$;
