import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../domain/feed_item.dart';
import '../domain/feed_repository.dart';

final feedRepositoryProvider = Provider<FeedRepository>(
  (ref) => SupabaseFeedRepository(Supabase.instance.client),
);

/// Calls the server-side `home_feed` function. Ranking happens in
/// Postgres (Bible §6); the app only renders what comes back.
class SupabaseFeedRepository implements FeedRepository {
  SupabaseFeedRepository(this._client);
  final SupabaseClient _client;

  @override
  Future<List<FeedItem>> fetchSection(
    FeedSection section, {
    int limit = 40,
    int offset = 0,
  }) async {
    try {
      final res = await _client.rpc<dynamic>(
        'home_feed',
        params: {
          'section': section.key,
          'page_size': limit,
          'page_offset': offset,
        },
      );
      return (res as List)
          .map((e) => FeedItem.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
    } on PostgrestException {
      throw Exception('Couldn\'t load your feed. Pull down to retry.');
    } catch (_) {
      throw Exception('Couldn\'t load your feed. Check your connection.');
    }
  }
}
