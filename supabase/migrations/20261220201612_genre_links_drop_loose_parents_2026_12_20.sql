delete from public.genre_links where (sub_slug, main_slug) in (('sandbox','simulation'),('story-rich','adventure'));
select public.refresh_genre_profiles(array(select id from public.games));
