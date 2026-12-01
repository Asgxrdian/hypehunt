import 'package:flutter_test/flutter_test.dart';
import 'package:hyperhunt/features/game_details/domain/game_details.dart';

void main() {
  test('store links follow the game\'s platforms, mobile skipped', () {
    const g = GameInfo(
      id: 'x',
      title: 'Elden Ring',
      platforms: ['pc', 'playstation', 'xbox', 'mobile'],
    );
    final links = storeLinksFor(g);
    expect(links.map((l) => l.platformSlug),
        ['pc', 'playstation', 'xbox']);
    expect(links.first.url, contains('Elden%20Ring'));
  });

  test('youtube fallback encodes the title', () {
    expect(youtubeTrailerSearchUrl('Hades II'),
        contains('Hades%20II%20official%20trailer'));
  });

  test('early access flag surfaces', () {
    const g = GameInfo(id: 'x', title: 'T', flags: ['early-access']);
    expect(g.isEarlyAccess, isTrue);
  });
}
