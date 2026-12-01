import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hyperhunt/features/home_feed/data/supabase_feed_repository.dart';
import 'package:hyperhunt/features/home_feed/domain/feed_item.dart';
import 'package:hyperhunt/features/home_feed/domain/feed_repository.dart';
import 'package:hyperhunt/features/home_feed/presentation/feed_controller.dart';

class FakeFeedRepository implements FeedRepository {
  bool failNext = false;
  final calls = <String>[];

  @override
  Future<List<FeedItem>> fetchSection(
    FeedSection section, {
    int limit = 40,
    int offset = 0,
  }) async {
    calls.add('${section.key}:$offset');
    if (failNext) {
      failNext = false;
      throw Exception('Couldn\'t load your feed.');
    }
    return [FeedItem(gameId: 'g-${section.key}', title: 'T ${section.key}')];
  }
}

void main() {
  late FakeFeedRepository fake;
  late ProviderContainer container;

  setUp(() {
    fake = FakeFeedRepository();
    container = ProviderContainer(
      overrides: [feedRepositoryProvider.overrideWithValue(fake)],
    );
    addTearDown(container.dispose);
  });

  test('each section loads independently through the rpc key', () async {
    final newItems = await container
        .read(feedControllerProvider(FeedSection.newReleases).future);
    final deals =
        await container.read(feedControllerProvider(FeedSection.deals).future);
    expect(newItems.single.gameId, 'g-new');
    expect(deals.single.gameId, 'g-deals');
    expect(fake.calls, containsAll(['new:0', 'deals:0']));
  });

  test('refresh recovers from an error state', () async {
    fake.failNext = true;
    final provider = feedControllerProvider(FeedSection.deals);
    await expectLater(
      container.read(provider.future),
      throwsA(isA<Exception>()),
    );
    expect(container.read(provider).hasError, isTrue);

    await container.read(provider.notifier).refresh();
    final state = container.read(provider);
    expect(state.hasValue, isTrue);
    expect(state.value!.single.title, 'T deals');
  });
}
