import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../domain/game_details.dart';
import '../domain/game_details_repository.dart';

final gameDetailsRepositoryProvider = Provider<GameDetailsRepository>(
  (ref) => SupabaseGameDetailsRepository(Supabase.instance.client),
);

/// Calls the `game-details` edge function, which lazily enriches the
/// game (description, screenshots, trailer) from RAWG on first view.
class SupabaseGameDetailsRepository implements GameDetailsRepository {
  SupabaseGameDetailsRepository(this._client);
  final SupabaseClient _client;

  @override
  Future<GameDetails> fetch(String gameId) async {
    try {
      final res = await _client.functions.invoke(
        'game-details',
        body: {'game_id': gameId},
      );
      final data = Map<String, dynamic>.from(res.data as Map);
      final game =
          GameInfo.fromJson(Map<String, dynamic>.from(data['game'] as Map));
      final deals = (data['deals'] as List? ?? const [])
          .map((e) => GameDeal.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
      final price = data['price'] == null
          ? null
          : RegionalPrice.fromJson(
              Map<String, dynamic>.from(data['price'] as Map));
      return GameDetails(game: game, deals: deals, price: price);
    } catch (_) {
      throw Exception('Couldn\'t load this game right now.');
    }
  }
}
