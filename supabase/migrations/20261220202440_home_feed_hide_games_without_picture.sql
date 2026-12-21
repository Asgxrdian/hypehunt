create table if not exists ops_backup.function_defs (name text, saved_at timestamptz default now(), def text);
insert into ops_backup.function_defs(name, def)
  select 'home_feed', pg_get_functiondef('public.home_feed(text,integer,integer)'::regprocedure);
do $$
declare d text; f text := 'and (gm.rawg_id is not null or gm.igdb_id is not null)';
begin
  d := pg_get_functiondef('public.home_feed(text,integer,integer)'::regprocedure);
  if (length(d) - length(replace(d, f, ''))) / length(f) <> 1 then raise exception 'provider filter count changed'; end if;
  d := replace(d, f, f || E'\n        and coalesce(gm.cover_url, '''') <> ''''  -- every listed game has a picture');
  if position('where d.fetched_at > now() - interval ''24 hours''' in d) = 0 then raise exception 'deals filter not found'; end if;
  d := replace(d, 'where d.fetched_at > now() - interval ''24 hours''',
               'where d.fetched_at > now() - interval ''24 hours''' || E'\n        and coalesce(gm.cover_url, '''') <> ''''');
  execute d;
end $$;
