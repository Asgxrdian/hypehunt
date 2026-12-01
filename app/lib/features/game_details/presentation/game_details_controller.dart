import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/supabase_game_details_repository.dart';
import '../domain/game_details.dart';

class GameDetailsController
    extends AutoDisposeFamilyAsyncNotifier<GameDetails, String> {
  @override
  Future<GameDetails> build(String arg) {
    return ref.watch(gameDetailsRepositoryProvider).fetch(arg);
  }
}

final gameDetailsControllerProvider = AsyncNotifierProvider.autoDispose
    .family<GameDetailsController, GameDetails, String>(
  GameDetailsController.new,
);
