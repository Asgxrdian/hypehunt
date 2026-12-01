import 'package:flutter_test/flutter_test.dart';
import 'package:hyperhunt/features/home_feed/domain/feed_filter.dart';
import 'package:hyperhunt/features/home_feed/domain/feed_item.dart';

FeedItem game(String id,
    {List<String> genres = const [], DateTime? date, int? rating}) {
  return FeedItem(
      gameId: id,
      title: id,
      genres: genres,
      releaseDate: date,
      metacritic: rating);
}

void main() {
  final items = [
    game('a', genres: ['action'], date: DateTime(2026, 11, 1), rating: 70),
    game('b', genres: ['indie'], date: DateTime(2026, 10, 1), rating: 90),
    game('c', genres: ['action', 'indie'], date: DateTime(2026, 12, 1)),
  ];

  test('relevance keeps the server order', () {
    final out =
        applyFeedFilter(items, const FeedFilter(), FeedSection.newReleases);
    expect(out.map((e) => e.gameId), ['a', 'b', 'c']);
  });

  test('genre filter keeps only matching games', () {
    final out = applyFeedFilter(
      items,
      const FeedFilter(genres: {'indie'}),
      FeedSection.newReleases,
    );
    expect(out.map((e) => e.gameId), ['b', 'c']);
  });

  test('release date sorts newest first for New', () {
    final out = applyFeedFilter(
      items,
      const FeedFilter(sort: FeedSort.releaseDate),
      FeedSection.newReleases,
    );
    expect(out.map((e) => e.gameId), ['c', 'a', 'b']);
  });

  test('release date sorts soonest first for Upcoming', () {
    final out = applyFeedFilter(
      items,
      const FeedFilter(sort: FeedSort.releaseDate),
      FeedSection.upcoming,
    );
    expect(out.map((e) => e.gameId), ['b', 'a', 'c']);
  });

  test('rating sorts highest first, unrated last', () {
    final out = applyFeedFilter(
      items,
      const FeedFilter(sort: FeedSort.rating),
      FeedSection.newReleases,
    );
    expect(out.map((e) => e.gameId), ['b', 'a', 'c']);
  });

  test('isActive flips with genres or non-default sort', () {
    expect(const FeedFilter().isActive, isFalse);
    expect(const FeedFilter(genres: {'action'}).isActive, isTrue);
    expect(const FeedFilter(sort: FeedSort.rating).isActive, isTrue);
  });
}
