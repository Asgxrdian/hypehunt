/// The user's taste data (`user_preferences` table). Pure Dart.
class UserPreferences {
  const UserPreferences({
    required this.favoriteGenres,
    required this.favoritePlatforms,
    this.region = 'US',
    this.advancedTooltips = false,
  });

  const UserPreferences.empty()
      : favoriteGenres = const [],
        favoritePlatforms = const [],
        region = 'US',
        advancedTooltips = false;

  final List<String> favoriteGenres;
  final List<String> favoritePlatforms;

  /// Where they game from (country code) — drives currency and, later,
  /// regional availability.
  final String region;

  final bool advancedTooltips;

  bool get isEmpty => favoriteGenres.isEmpty && favoritePlatforms.isEmpty;

  UserPreferences copyWith({
    List<String>? favoriteGenres,
    List<String>? favoritePlatforms,
    String? region,
    bool? advancedTooltips,
  }) =>
      UserPreferences(
        favoriteGenres: favoriteGenres ?? this.favoriteGenres,
        favoritePlatforms: favoritePlatforms ?? this.favoritePlatforms,
        region: region ?? this.region,
        advancedTooltips: advancedTooltips ?? this.advancedTooltips,
      );
}
