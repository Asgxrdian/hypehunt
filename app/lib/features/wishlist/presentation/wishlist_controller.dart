import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../home_feed/domain/feed_item.dart';
import '../data/supabase_wishlist_repository.dart';

/// The set of wishlisted game ids — single source of truth for every
/// heart in the app. Toggle optimistically; revert on failure.
class WishlistIdsController extends AutoDisposeAsyncNotifier<Set<String>> {
  @override
  Future<Set<String>> build() =>
      ref.watch(wishlistRepositoryProvider).fetchWishlistedIds();

  Future<bool> toggle(String gameId) async {
    final current = state.valueOrNull ?? <String>{};
    final adding = !current.contains(gameId);
    // optimistic flip
    state = AsyncData(
      adding ? {...current, gameId} : ({...current}..remove(gameId)),
    );
    try {
      final repo = ref.read(wishlistRepositoryProvider);
      adding ? await repo.add(gameId) : await repo.remove(gameId);
      ref.invalidate(wishlistItemsProvider);
      return true;
    } catch (_) {
      state = AsyncData(current); // revert
      return false;
    }
  }
}

final wishlistIdsProvider =
    AsyncNotifierProvider.autoDispose<WishlistIdsController, Set<String>>(
  WishlistIdsController.new,
);

/// The full wishlist as cards, newest first.
final wishlistItemsProvider =
    FutureProvider.autoDispose<List<FeedItem>>((ref) {
  return ref.watch(wishlistRepositoryProvider).fetchWishlist();
});
