import 'feed_item.dart';

enum FeedSort {
  relevance('For you'),
  releaseDate('Release date'),
  rating('Rating');

  const FeedSort(this.label);
  final String label;
}

/// Client-side filter over an already-ranked feed page. Pure Dart.
class FeedFilter {
  const FeedFilter({
    this.genres = const <String>{},
    this.sort = FeedSort.relevance,
  });

  final Set<String> genres;
  final FeedSort sort;

  bool get isActive => genres.isNotEmpty || sort != FeedSort.relevance;

  FeedFilter copyWith({Set<String>? genres, FeedSort? sort}) =>
      FeedFilter(genres: genres ?? this.genres, sort: sort ?? this.sort);

  FeedFilter toggleGenre(String slug) {
    final next = Set<String>.from(genres);
    next.contains(slug) ? next.remove(slug) : next.add(slug);
    return copyWith(genres: next);
  }
}

List<FeedItem> applyFeedFilter(
  List<FeedItem> items,
  FeedFilter filter,
  FeedSection section,
) {
  // Close matches count: filtering on Action keeps a Soulslike (its
  // subgenre implies Action) even when 'action' isn't a listed genre.
  var out = filter.genres.isEmpty
      ? List<FeedItem>.from(items)
      : items.where((i) => filter.genres.any(i.matchesGenre)).toList();

  int dateCompare(FeedItem a, FeedItem b) {
    final da = a.releaseDate, db = b.releaseDate;
    if (da == null && db == null) return 0;
    if (da == null) return 1; // nulls last
    if (db == null) return -1;
    // Upcoming reads soonest-first; everything else newest-first.
    return section == FeedSection.upcoming
        ? da.compareTo(db)
        : db.compareTo(da);
  }

  switch (filter.sort) {
    case FeedSort.relevance:
      break; // server ranking already is relevance
    case FeedSort.releaseDate:
      out.sort(dateCompare);
    case FeedSort.rating:
      out.sort((a, b) {
        final ra = a.metacritic, rb = b.metacritic;
        if (ra == null && rb == null) return 0;
        if (ra == null) return 1;
        if (rb == null) return -1;
        return rb.compareTo(ra);
      });
  }
  return out;
}
