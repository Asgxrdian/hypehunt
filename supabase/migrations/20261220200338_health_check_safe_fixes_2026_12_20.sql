-- Security: trigger-only function should not be callable via /rpc
revoke execute on function public.handle_new_user() from public, anon, authenticated;
-- Security: pin search_path
alter function public.set_updated_at() set search_path = '';
-- Performance: evaluate auth.uid() once per query in RLS (same rules)
alter policy "owner full access to alerts" on public.alerts using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy "owner reads own notification log" on public.notifications_log using ((select auth.uid()) = user_id);
alter policy "users update own profile" on public.profiles using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
alter policy "owner full access to preferences" on public.user_preferences using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
alter policy "owner full access to wishlist" on public.wishlist_items using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
-- Performance: index foreign keys
create index if not exists alerts_game_id_idx on public.alerts (game_id);
create index if not exists deals_store_id_idx on public.deals (store_id);
create index if not exists notifications_log_deal_id_idx on public.notifications_log (deal_id);
create index if not exists price_history_store_id_idx on public.price_history (store_id);
