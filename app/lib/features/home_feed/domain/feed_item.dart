/// One card in the personalized feed. Deal fields are null for the
/// New/Upcoming sections. Pure Dart.
class FeedItem {
  const FeedItem({
    required this.gameId,
    required this.title,
    this.coverUrl,
    this.releaseDate,
    this.genres = const [],
    this.platforms = const [],
    this.metacritic,
    this.bestPrice,
    this.currency = 'USD',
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
  final List<String> platforms;
  final int? metacritic;

  /// Verified current cheapest PC price, when we have one (null = we
  /// honestly don't know; the UI shows nothing rather than a guess).
  final double? bestPrice;

  /// Currency code for [bestPrice] (region-aware: EUR, GBP, BRL, ...).
  final String currency;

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

  factory FeedItem.fromJson(Map<String, dynamic> j) {
    return FeedItem(
      gameId: j['game_id'] as String,
      title: j['title'] as String? ?? 'Unknown game',
      coverUrl: j['cover_url'] as String?,
      releaseDate: j['release_date'] == null
          ? null
          : DateTime.tryParse(j['release_date'] as String),
      genres: List<String>.from(j['genres'] as List? ?? const []),
      platforms: List<String>.from(j['platforms'] as List? ?? const []),
      metacritic: (j['metacritic'] as num?)?.toInt(),
      bestPrice: (j['best_price'] as num?)?.toDouble(),
      currency: j['currency'] as String? ?? 'USD',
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
