import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../home_feed/domain/feed_item.dart';
import '../domain/wishlist_repository.dart';

final wishlistRepositoryProvider = Provider<WishlistRepository>(
  (ref) => SupabaseWishlistRepository(Supabase.instance.client),
);

class SupabaseWishlistRepository implements WishlistRepository {
  SupabaseWishlistRepository(this._client);
  final SupabaseClient _client;

  String get _uid {
    final user = _client.auth.currentUser;
    if (user == null) throw Exception('You need to be signed in for that');
    return user.id;
  }

  @override
  Future<List<FeedItem>> fetchWishlist() async {
    try {
      final rows = await _client
          .from('wishlist_items')
          .select('added_at, games(id, title, cover_url, release_date, '
              'genres, platforms, metacritic, best_price, flags)')
          .eq('user_id', _uid)
          .order('added_at', ascending: false);
      return [
        for (final row in rows)
          if (row['games'] != null)
            FeedItem.fromJson({
              ...Map<String, dynamic>.from(row['games'] as Map),
              'game_id': (row['games'] as Map)['id'],
            }),
      ];
    } catch (_) {
      throw Exception('Couldn\'t load your wishlist.');
    }
  }

  @override
  Future<Set<String>> fetchWishlistedIds() async {
    try {
      final rows = await _client
          .from('wishlist_items')
          .select('game_id')
          .eq('user_id', _uid);
      return {for (final r in rows) r['game_id'] as String};
    } catch (_) {
      return {};
    }
  }

  @override
  Future<void> add(String gameId) async {
    try {
      await _client.from('wishlist_items').upsert(
        {'user_id': _uid, 'game_id': gameId},
        onConflict: 'user_id,game_id',
        ignoreDuplicates: true,
      );
    } catch (_) {
      throw Exception('Couldn\'t add that to your wishlist.');
    }
  }

  @override
  Future<void> remove(String gameId) async {
    try {
      await _client
          .from('wishlist_items')
          .delete()
          .eq('user_id', _uid)
          .eq('game_id', gameId);
    } catch (_) {
      throw Exception('Couldn\'t remove that from your wishlist.');
    }
  }
}
