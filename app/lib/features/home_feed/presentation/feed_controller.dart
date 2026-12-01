import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/supabase_feed_repository.dart';
import '../domain/feed_item.dart';

const _pageSize = 40;

class FeedController
    extends AutoDisposeFamilyAsyncNotifier<List<FeedItem>, FeedSection> {
  bool _endReached = false;
  bool _loadingMore = false;

  @override
  Future<List<FeedItem>> build(FeedSection arg) async {
    _endReached = false;
    _loadingMore = false;
    final first = await ref
        .watch(feedRepositoryProvider)
        .fetchSection(arg, limit: _pageSize, offset: 0);
    _endReached = first.length < _pageSize;
    return first;
  }

  Future<void> refresh() async {
    _endReached = false;
    _loadingMore = false;
    state = await AsyncValue.guard(() async {
      final first = await ref
          .read(feedRepositoryProvider)
          .fetchSection(arg, limit: _pageSize, offset: 0);
      _endReached = first.length < _pageSize;
      return first;
    });
  }

  /// Appends the next page when the user nears the bottom. Safe to call
  /// repeatedly; no-ops while loading or after the catalog runs out.
  Future<void> loadMore() async {
    final current = state.valueOrNull;
    if (current == null || _endReached || _loadingMore) return;
    _loadingMore = true;
    try {
      final next = await ref
          .read(feedRepositoryProvider)
          .fetchSection(arg, limit: _pageSize, offset: current.length);
      _endReached = next.length < _pageSize;
      if (next.isNotEmpty) {
        final seen = current.map((e) => e.dealId ?? e.gameId).toSet();
        state = AsyncData([
          ...current,
          ...next.where((e) => seen.add(e.dealId ?? e.gameId)),
        ]);
      }
    } catch (_) {
      // Silent: the user still has a full page; pull-to-refresh recovers.
    } finally {
      _loadingMore = false;
    }
  }
}

final feedControllerProvider = AsyncNotifierProvider.autoDispose
    .family<FeedController, List<FeedItem>, FeedSection>(FeedController.new);
