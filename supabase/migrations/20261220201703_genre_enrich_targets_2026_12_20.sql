create or replace function public.genre_enrich_targets(p_limit int default 40)
returns table (id uuid, title text, steam_app_id bigint, igdb_id bigint, cheapshark_game_id bigint)
language sql stable set search_path = '' as $$
  select g.id, g.title, g.steam_app_id, g.igdb_id, g.cheapshark_game_id
  from public.games g
  left join public.game_genre_sync s on s.game_id = g.id
  where s.game_id is null or s.checked_at < now() - interval '30 days'
  order by (s.game_id is null) desc,
           (g.release_date between current_date - 120 and current_date + 365) desc nulls last,
           exists (select 1 from public.deals d where d.game_id = g.id) desc,
           g.created_at desc
  limit greatest(1, least(coalesce(p_limit, 40), 80));
$$;
revoke execute on function public.genre_enrich_targets(int) from public, anon, authenticated;
grant execute on function public.genre_enrich_targets(int) to service_role;
