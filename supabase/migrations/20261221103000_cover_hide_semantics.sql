-- Cover columns now have two distinct "no picture" meanings:
--   null = missing/unknown (an ingestion job sent nothing): the keep-rule
--          restores the old art, and the prefer-rule may construct a
--          Steam fallback for brand-new rows.
--   ''   = deliberately hidden by verify-covers (it checked everywhere;
--          no working art exists): respected by both triggers, hidden by
--          the feeds. Without this split, the keep-rule silently restored
--          the dead cover that verify-covers was trying to retire.
create or replace function public.keep_existing_cover()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.cover_url is null and old.cover_url is not null and old.cover_url <> '' then
    new.cover_url := old.cover_url;
  elsif new.cover_url like '%media.rawg.io%'
        and old.cover_url is not null and old.cover_url <> ''
        and old.cover_url not like '%media.rawg.io%' then
    new.cover_url := old.cover_url;
  end if;
  return new;
end $$;

create or replace function public.prefer_real_cover()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.steam_app_id is not null and new.cover_url is null then
    new.cover_url := 'https://cdn.cloudflare.steamstatic.com/steam/apps/' || new.steam_app_id || '/header.jpg';
  end if;
  return new;
end $$;
