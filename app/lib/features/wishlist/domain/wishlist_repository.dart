import '../../home_feed/domain/feed_item.dart';

/// Contract for the user's wishlist. RLS enforces ownership server-side.
abstract interface class WishlistRepository {
  /// The user's saved games, newest first, as feed-style cards.
  Future<List<FeedItem>> fetchWishlist();

  /// Game ids currently wishlisted (drives heart states everywhere).
  Future<Set<String>> fetchWishlistedIds();

  Future<void> add(String gameId);

  Future<void> remove(String gameId);
}
