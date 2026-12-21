/// One card in the personalized feed. Deal fields are null for the
/// New/Upcoming sections. Pure Dart.
class FeedItem {
  const FeedItem({
    required this.gameId,
    required this.title,
    this.coverUrl,
    this.releaseDate,
    this.genres = const [],
    this.mainGenres = const [],
    this.subgenres = const [],
    this.closeGenres = const [],
    this.genresEstimated = false,
    this.matchKind,
    this.matchVia,
    this.platforms = const [],
    this.metacritic,
    this.bestPrice,
    this.currency = 'USD',
    this.estimated = false,
    this.flags = const [],
    this.reason,
    this.dealId,
    this.price,
    this.retailPrice,
    this.discountPct,
    this.dealUrl,
    this.storeName,
    this.storeIconUrl,
    this.pricesUpdatedAt,
  });

  final String gameId;
  final String title;
  final String? coverUrl;
  final DateTime? releaseDate;
  final List<String> genres;

  /// Server genre profile (derived by DB triggers from games.genres plus
  /// game_genre_tags; the app never writes genres):
  /// [mainGenres] = genres the game directly has; [subgenres] = styles
  /// ('souls-like', 'fps'); [closeGenres] = main genres implied only by a
  /// subgenre — a close match, not an exact one.
  final List<String> mainGenres;
  final List<String> subgenres;
  final List<String> closeGenres;

  /// True when the genre profile is our best GUESS for a game with no real
  /// genre data yet (just announced). The UI labels it honestly.
  final bool genresEstimated;

  /// Why this game matched the user's taste: 'exact' | 'close' | null,
  /// and for close matches, the subgenre it came through
  /// (reason 'action' via 'souls-like' -> "Action · Soulslike").
  final String? matchKind;
  final String? matchVia;

  final List<String> platforms;
  final int? metacritic;

  /// Verified current cheapest PC price, when we have one (null = we
  /// honestly don't know; the UI shows nothing rather than a guess).
  final double? bestPrice;

  /// Currency code for [bestPrice] (region-aware: EUR, GBP, BRL, ...).
  final String currency;

  /// True when [bestPrice] is an FX-converted ESTIMATE of the US price
  /// rather than a verified store price. The UI must show it with "~" —
  /// an honest approximation beats a blank, but never poses as real.
  final bool estimated;

  /// Status markers from the catalog ('early-access', later 'demo',
  /// 'beta' via IGDB).
  final List<String> flags;

  /// Genre slug that matched the user's taste, when one did
  /// ("explainable recommendations" — show why, honestly).
  final String? reason;

  final String? dealId;
  final double? price;
  final double? retailPrice;
  final int? discountPct;
  final String? dealUrl;
  final String? storeName;
  final String? storeIconUrl;
  final DateTime? pricesUpdatedAt;

  bool get isDeal => dealId != null;

  /// Whether this game counts for [slug] — exactly (has the genre or
  /// subgenre) or closely (a subgenre implies it). Used by the feed filter
  /// so a Soulslike still shows under an Action filter.
  bool matchesGenre(String slug) =>
      genres.contains(slug) ||
      mainGenres.contains(slug) ||
      subgenres.contains(slug) ||
      closeGenres.contains(slug);

  factory FeedItem.fromJson(Map<String, dynamic> j) {
    return FeedItem(
      gameId: j['game_id'] as String,
      title: j['title'] as String? ?? 'Unknown game',
      coverUrl: j['cover_url'] as String?,
      releaseDate: j['release_date'] == null
          ? null
          : DateTime.tryParse(j['release_date'] as String),
      genres: List<String>.from(j['genres'] as List? ?? const []),
      mainGenres: List<String>.from(j['main_genres'] as List? ?? const []),
      subgenres: List<String>.from(j['subgenres'] as List? ?? const []),
      closeGenres: List<String>.from(j['close_genres'] as List? ?? const []),
      genresEstimated: j['genres_estimated'] as bool? ?? false,
      matchKind: j['match_kind'] as String?,
      matchVia: j['match_via'] as String?,
      platforms: List<String>.from(j['platforms'] as List? ?? const []),
      metacritic: (j['metacritic'] as num?)?.toInt(),
      bestPrice: (j['best_price'] as num?)?.toDouble(),
      currency: j['currency'] as String? ?? 'USD',
      estimated: j['estimated'] as bool? ?? false,
      flags: List<String>.from(j['flags'] as List? ?? const []),
      reason: j['reason'] as String?,
      dealId: j['deal_id'] as String?,
      price: (j['price'] as num?)?.toDouble(),
      retailPrice: (j['retail_price'] as num?)?.toDouble(),
      discountPct: (j['discount_pct'] as num?)?.toInt(),
      dealUrl: j['deal_url'] as String?,
      storeName: j['store_name'] as String?,
      storeIconUrl: j['store_icon_url'] as String?,
      pricesUpdatedAt: j['prices_updated_at'] == null
          ? null
          : DateTime.tryParse(j['prices_updated_at'] as String)?.toLocal(),
    );
  }
}

enum FeedSection {
  newReleases('new', 'New'),
  upcoming('upcoming', 'Upcoming'),
  deals('deals', 'Deals');

  const FeedSection(this.key, this.label);
  final String key;
  final String label;
}
