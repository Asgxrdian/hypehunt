/// Full game record + its live deals, for the details screen. Pure Dart.
class GameInfo {
  const GameInfo({
    required this.id,
    required this.title,
    this.coverUrl,
    this.releaseDate,
    this.genres = const [],
    this.mainGenres = const [],
    this.subgenres = const [],
    this.genresEstimated = false,
    this.platforms = const [],
    this.metacritic,
    this.description,
    this.screenshots = const [],
    this.trailerUrl,
    this.website,
    this.flags = const [],
    this.bestPrice,
    this.storeLinks = const [],
  });

  final String id;
  final String title;
  final String? coverUrl;
  final DateTime? releaseDate;
  final List<String> genres;

  /// Server genre profile (derived server-side; the app never writes
  /// genres). [mainGenres] = headline genres, [subgenres] = styles like
  /// Soulslike or FPS, shown as their own quieter chips.
  final List<String> mainGenres;
  final List<String> subgenres;

  /// True when the genres are our best GUESS (just-announced game with no
  /// real genre data yet) — the page labels them "Estimated".
  final bool genresEstimated;

  final List<String> platforms;
  final int? metacritic;
  final String? description;
  final List<String> screenshots;
  final String? trailerUrl;
  final String? website;
  final List<String> flags;
  final double? bestPrice;

  /// Real store page URLs from RAWG ({store_id, url}).
  final List<Map<String, dynamic>> storeLinks;

  bool get isEarlyAccess => flags.contains('early-access');

  factory GameInfo.fromJson(Map<String, dynamic> j) => GameInfo(
        id: j['id'] as String,
        title: j['title'] as String? ?? 'Unknown game',
        coverUrl: j['cover_url'] as String?,
        releaseDate: j['release_date'] == null
            ? null
            : DateTime.tryParse(j['release_date'] as String),
        genres: List<String>.from(j['genres'] as List? ?? const []),
        mainGenres: List<String>.from(j['main_genres'] as List? ?? const []),
        subgenres: List<String>.from(j['subgenres'] as List? ?? const []),
        genresEstimated: j['genres_estimated'] as bool? ?? false,
        platforms: List<String>.from(j['platforms'] as List? ?? const []),
        metacritic: (j['metacritic'] as num?)?.toInt(),
        description: j['description'] as String?,
        screenshots: List<String>.from(j['screenshots'] as List? ?? const []),
        trailerUrl: j['trailer_url'] as String?,
        website: j['website'] as String?,
        flags: List<String>.from(j['flags'] as List? ?? const []),
        bestPrice: (j['best_price'] as num?)?.toDouble(),
        storeLinks: [
          for (final e in (j['store_links'] as List? ?? const []))
            Map<String, dynamic>.from(e as Map),
        ],
      );
}

class GameDeal {
  const GameDeal({
    required this.id,
    required this.price,
    required this.retailPrice,
    required this.discountPct,
    required this.dealUrl,
    this.storeName,
    this.storeIconUrl,
    this.fetchedAt,
  });

  final String id;
  final double price;
  final double retailPrice;
  final int discountPct;
  final String dealUrl;
  final String? storeName;
  final String? storeIconUrl;
  final DateTime? fetchedAt;

  factory GameDeal.fromJson(Map<String, dynamic> j) {
    final store = j['stores'] as Map?;
    return GameDeal(
      id: j['id'] as String,
      price: (j['price'] as num).toDouble(),
      retailPrice: (j['retail_price'] as num).toDouble(),
      discountPct: (j['discount_pct'] as num).toInt(),
      dealUrl: j['deal_url'] as String,
      storeName: store?['name'] as String?,
      storeIconUrl: store?['icon_url'] as String?,
      fetchedAt: j['fetched_at'] == null
          ? null
          : DateTime.tryParse(j['fetched_at'] as String)?.toLocal(),
    );
  }
}

/// The price to show for the caller's own region, resolved server-side:
/// real store price first; otherwise a clearly-flagged FX estimate of the
/// US price (shown with "~"); null when we honestly know nothing.
class RegionalPrice {
  const RegionalPrice({
    required this.amount,
    required this.currency,
    required this.estimated,
    required this.region,
  });

  final double amount;
  final String currency;
  final bool estimated;
  final String region;

  factory RegionalPrice.fromJson(Map<String, dynamic> j) => RegionalPrice(
        amount: (j['amount'] as num).toDouble(),
        currency: j['currency'] as String? ?? 'USD',
        estimated: j['estimated'] as bool? ?? false,
        region: j['region'] as String? ?? 'US',
      );
}

class GameDetails {
  const GameDetails({required this.game, required this.deals, this.price});
  final GameInfo game;
  final List<GameDeal> deals;

  /// Region-correct price for the signed-in user (may be an estimate).
  final RegionalPrice? price;
}

/// Where to look for this game, per platform the game actually supports.
/// These are store SEARCH links (honest: we link to the storefront's own
/// search for the title; we never fabricate a product page).
class StoreLink {
  const StoreLink(this.platformSlug, this.label, this.url);
  final String platformSlug;
  final String label;
  final String url;
}

List<StoreLink> storeLinksFor(GameInfo game) {
  // 1) Real product pages from RAWG, when we have them.
  const byStoreId = <int, (String, String)>{
    1: ('pc', 'Steam'),
    5: ('pc', 'GOG'),
    11: ('pc', 'Epic Games'),
    9: ('pc', 'itch.io'),
    3: ('playstation', 'PlayStation Store'),
    2: ('xbox', 'Xbox Store'),
    7: ('xbox', 'Xbox 360 Store'),
    6: ('nintendo-switch', 'Nintendo eShop'),
    4: ('mobile', 'App Store'),
    8: ('mobile', 'Google Play'),
  };
  final real = <StoreLink>[];
  final seen = <String>{};
  for (final link in game.storeLinks) {
    final id = (link['store_id'] as num?)?.toInt();
    final url = link['url'] as String?;
    final info = id == null ? null : byStoreId[id];
    if (info == null || url == null || !url.startsWith('http')) continue;
    if (seen.add(info.$2)) real.add(StoreLink(info.$1, info.$2, url));
  }
  if (real.isNotEmpty) return real;

  // 2) Honest fallback: the store's own search for the title.
  final q = Uri.encodeComponent(game.title);
  final links = <StoreLink>[];
  for (final p in game.platforms) {
    switch (p) {
      case 'pc':
        links.add(StoreLink(
            'pc', 'Steam', 'https://store.steampowered.com/search/?term=$q'));
      case 'playstation':
        links.add(StoreLink('playstation', 'PlayStation Store',
            'https://store.playstation.com/search/$q'));
      case 'xbox':
        links.add(StoreLink(
            'xbox', 'Xbox Store', 'https://www.xbox.com/Search/Results?q=$q'));
      case 'nintendo-switch':
        links.add(StoreLink('nintendo-switch', 'Nintendo eShop',
            'https://www.nintendo.com/us/search/#q=$q'));
    }
  }
  return links;
}

/// Human labels for status flags; unknown flags stay hidden.
const kFlagLabels = <String, String>{
  'early-access': 'Early Access',
  'beta': 'Beta',
  'alpha': 'Alpha',
  'demo': 'Demo available',
  'playtest': 'Playtest',
};

/// YouTube search fallback when RAWG has no hosted trailer.
String youtubeTrailerSearchUrl(String title) =>
    'https://www.youtube.com/results?search_query=${Uri.encodeComponent("$title official trailer")}';
