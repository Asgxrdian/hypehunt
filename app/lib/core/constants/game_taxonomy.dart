/// Canonical genre and platform vocabularies (Bible §5, M1 spec §4).
///
/// `slug` is what we STORE (RAWG's stable identifiers, joinable against
/// `games.genres` in feed queries). `label` is what we SHOW. Never store
/// labels; never show slugs.
class TaxonomyEntry {
  const TaxonomyEntry(this.slug, this.label);
  final String slug;
  final String label;
}

const kGenres = <TaxonomyEntry>[
  TaxonomyEntry('action', 'Action'),
  TaxonomyEntry('adventure', 'Adventure'),
  TaxonomyEntry('role-playing-games-rpg', 'RPG'),
  TaxonomyEntry('shooter', 'Shooter'),
  TaxonomyEntry('strategy', 'Strategy'),
  TaxonomyEntry('indie', 'Indie'),
  TaxonomyEntry('simulation', 'Simulation'),
  TaxonomyEntry('puzzle', 'Puzzle'),
  TaxonomyEntry('platformer', 'Platformer'),
  TaxonomyEntry('racing', 'Racing'),
  TaxonomyEntry('sports', 'Sports'),
  TaxonomyEntry('fighting', 'Fighting'),
  TaxonomyEntry('massively-multiplayer', 'MMO'),
  TaxonomyEntry('casual', 'Casual'),
  TaxonomyEntry('arcade', 'Arcade'),
  TaxonomyEntry('family', 'Family'),
  TaxonomyEntry('board-games', 'Board Games'),
  TaxonomyEntry('card', 'Card'),
  TaxonomyEntry('educational', 'Educational'),
];

const kPlatforms = <TaxonomyEntry>[
  TaxonomyEntry('pc', 'PC'),
  TaxonomyEntry('playstation', 'PlayStation'),
  TaxonomyEntry('xbox', 'Xbox'),
  TaxonomyEntry('nintendo-switch', 'Nintendo Switch'),
  TaxonomyEntry('mobile', 'Mobile'),
];

/// Labels for the server's genre taxonomy (public.genre_catalog) where the
/// cleaned-up-slug fallback would read badly. Mirrors the DB labels; slugs
/// the fallback already renders well (e.g. 'stealth' -> 'Stealth') are
/// omitted on purpose.
const kTaxonomyLabels = <String, String>{
  'souls-like': 'Soulslike',
  'action-rpg': 'Action RPG',
  'jrpg': 'JRPG',
  'tactical-rpg': 'Tactical RPG',
  'mmorpg': 'MMORPG',
  '2d-platformer': '2D Platformer',
  '3d-platformer': '3D Platformer',
  'beat-em-up': "Beat 'em Up",
  'fps': 'First-Person Shooter',
  'third-person-shooter': 'Third-Person Shooter',
  'shmup': "Shoot 'em Up",
  'rts': 'Real-Time Strategy',
  'turn-based-strategy': 'Turn-Based Strategy',
  '4x': '4X',
  'moba': 'MOBA',
  'life-sim': 'Life Sim',
  'farming-sim': 'Farming Sim',
  'colony-sim': 'Colony Sim',
  'point-and-click': 'Point and Click',
  'sim-racing': 'Sim Racing',
};

/// Human label for any stored slug; falls back to a cleaned-up slug so
/// unknown values (e.g. a new RAWG genre) never render as raw slugs.
String labelForSlug(String slug) {
  final t = kTaxonomyLabels[slug];
  if (t != null) return t;
  for (final e in kGenres) {
    if (e.slug == slug) return e.label;
  }
  for (final e in kPlatforms) {
    if (e.slug == slug) return e.label;
  }
  return slug
      .split('-')
      .where((w) => w.isNotEmpty)
      .map((w) => '${w[0].toUpperCase()}${w.substring(1)}')
      .join(' ');
}
