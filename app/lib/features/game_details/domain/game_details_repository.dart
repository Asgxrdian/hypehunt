import 'game_details.dart';

abstract interface class GameDetailsRepository {
  Future<GameDetails> fetch(String gameId);
}
