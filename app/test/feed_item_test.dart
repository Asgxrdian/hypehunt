import 'package:flutter_test/flutter_test.dart';
import 'package:hyperhunt/features/home_feed/domain/feed_item.dart';

void main() {
  test('parses a deal card from home_feed json', () {
    final item = FeedItem.fromJson({
      'game_id': 'abc',
      'title': 'Mark of the Deep',
      'cover_url': 'https://x/y.jpg',
      'release_date': null,
      'genres': ['action'],
      'platforms': ['pc'],
      'metacritic': null,
      'reason': 'action',
      'deal_id': 'd1',
      'price': 0.00,
      'retail_price': 19.99,
      'discount_pct': 100,
      'deal_url': 'https://www.cheapshark.com/redirect?dealID=x',
      'store_name': 'Epic Games Store',
      'store_icon_url': null,
      'prices_updated_at': '2026-11-21T21:25:39.728+00:00',
    });
    expect(item.isDeal, isTrue);
    expect(item.price, 0.0);
    expect(item.retailPrice, 19.99);
    expect(item.discountPct, 100);
    expect(item.reason, 'action');
    expect(item.storeName, 'Epic Games Store');
  });

  test('parses a plain catalog card (no deal fields)', () {
    final item = FeedItem.fromJson({
      'game_id': 'g2',
      'title': 'Some RPG',
      'release_date': '2026-10-01',
      'genres': ['role-playing-games-rpg'],
      'platforms': ['pc', 'playstation'],
      'metacritic': 88,
      'best_price': 29.99,
      'reason': null,
    });
    expect(item.isDeal, isFalse);
    expect(item.releaseDate, DateTime(2026, 10, 1));
    expect(item.metacritic, 88);
    expect(item.bestPrice, 29.99);
  });
}
