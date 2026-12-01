import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hyperhunt/features/home_feed/domain/feed_item.dart';
import 'package:hyperhunt/features/wishlist/data/supabase_wishlist_repository.dart';
import 'package:hyperhunt/features/wishlist/domain/wishlist_repository.dart';
import 'package:hyperhunt/features/wishlist/presentation/wishlist_controller.dart';

class FakeWishlistRepository implements WishlistRepository {
  final ids = <String>{'existing'};
  bool failNext = false;
  final calls = <String>[];

  void _maybeFail() {
    if (failNext) {
      failNext = false;
      throw Exception('boom');
    }
  }

  @override
  Future<List<FeedItem>> fetchWishlist() async =>
      [for (final id in ids) FeedItem(gameId: id, title: id)];

  @override
  Future<Set<String>> fetchWishlistedIds() async => Set.from(ids);

  @override
  Future<void> add(String gameId) async {
    calls.add('add:$gameId');
    _maybeFail();
    ids.add(gameId);
  }

  @override
  Future<void> remove(String gameId) async {
    calls.add('remove:$gameId');
    _maybeFail();
    ids.remove(gameId);
  }
}

void main() {
  late FakeWishlistRepository fake;
  late ProviderContainer container;

  setUp(() {
    fake = FakeWishlistRepository();
    container = ProviderContainer(
      overrides: [wishlistRepositoryProvider.overrideWithValue(fake)],
    );
    addTearDown(container.dispose);
  });

  test('toggle adds a new game and removes an existing one', () async {
    await container.read(wishlistIdsProvider.future);
    final notifier = container.read(wishlistIdsProvider.notifier);

    expect(await notifier.toggle('new-game'), isTrue);
    expect(container.read(wishlistIdsProvider).value, contains('new-game'));
    expect(fake.calls, contains('add:new-game'));

    expect(await notifier.toggle('existing'), isTrue);
    expect(container.read(wishlistIdsProvider).value,
        isNot(contains('existing')));
    expect(fake.calls, contains('remove:existing'));
  });

  test('failed toggle reverts the optimistic flip', () async {
    await container.read(wishlistIdsProvider.future);
    fake.failNext = true;
    final ok =
        await container.read(wishlistIdsProvider.notifier).toggle('new-game');
    expect(ok, isFalse);
    expect(container.read(wishlistIdsProvider).value,
        isNot(contains('new-game')));
  });
}
