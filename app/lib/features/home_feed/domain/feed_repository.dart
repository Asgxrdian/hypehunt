import 'feed_item.dart';

abstract interface class FeedRepository {
  Future<List<FeedItem>> fetchSection(
    FeedSection section, {
    int limit = 40,
    int offset = 0,
  });
}
