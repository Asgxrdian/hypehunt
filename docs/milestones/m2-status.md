# M2 — Personalized Home: status (2026-11-21)

Goal: open HyperHunt → see real games you'd like across New | Upcoming |
Deals, tap a game, see where to buy it.

## Backend — DEPLOYED AND LIVE (done via Supabase MCP)
- Edge function `refresh-deals`: CheapShark stores + top-120 deals,
  canonical game matching per Bible §4 (steam app id → cheapshark id →
  exact title; unmatched games created at confidence 0.6). VERIFIED:
  35 stores, 65 games, 120 deals live; zero errors.
- Edge function `refresh-catalog`: RAWG recent + upcoming releases,
  plus one focused page per genre that real users picked. Deployed but
  WAITING on the RAWG_API_KEY secret (set via dashboard prompt).
- `home_feed(section)` Postgres function: rule-based ranking (genre
  match ×2, platform ×1), per-section shapes, "reason" field, empty
  prefs degrade to general feed. VERIFIED: deals section returns 40
  ranked cards.
- pg_cron: catalog daily 09:17 UTC, deals every 6h at :23, via pg_net.
  Both functions self-throttle (20 min) so public triggers can't burn
  API quota.

## App — IN THIS BUNDLE (extract over repo root, replace files)
- features/home_feed: FeedItem, repository (rpc home_feed), controller,
  HomeScreen with New|Upcoming|Deals tabs, pull-to-refresh, four UI
  states, "Because you like X" reason lines, discount badges.
- features/game_details: game + live deals (store, price, strikethrough
  retail, % off, "Get deal" opens the store), "Prices updated X ago".
- Router: Home tab is real; /game/:id added.
- New dependency: url_launcher (justified in pubspec).
- Taxonomy: labelForSlug() added.
- Tests: feed_item_test, feed_controller_test.

## Remaining to call M2 done
1. RAWG_API_KEY secret set → trigger refresh-catalog → New/Upcoming fill.
2. `flutter pub get` + analyze + test green; run on emulator.
3. Verify: account with Fighting+PC sees a visibly different feed than
   an account with other prefs; skipped prefs → general feed.
4. Commit M1+M2 and push.
