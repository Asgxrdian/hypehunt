import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/constants/game_taxonomy.dart';
import '../../../core/widgets/platform_icons.dart';
import '../../../core/utils/format.dart';
import '../domain/feed_filter.dart';
import '../domain/feed_item.dart';
import 'account_drawer.dart';
import 'feed_controller.dart';
import 'feed_filter_sheet.dart';

/// The personalized homepage: New | Upcoming | Deals.
/// Top bar carries search + account; no app-name header (founder note).
class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tab =
      TabController(length: FeedSection.values.length, vsync: this);

  FeedSection get _section => FeedSection.values[_tab.index];

  @override
  void initState() {
    super.initState();
    _tab.addListener(() {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _tab.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final filterActive = ref.watch(
      feedFilterProvider(_section).select((f) => f.isActive),
    );

    return Scaffold(
      endDrawer: const AccountDrawer(),
      appBar: AppBar(
        automaticallyImplyLeading: false,
        titleSpacing: 16,
        title: _SearchPill(onTap: () => context.push('/search')),
        actions: [
          IconButton(
            tooltip: 'Filter & sort',
            onPressed: () => showFeedFilterSheet(context, _section),
            icon: Badge(
              isLabelVisible: filterActive,
              backgroundColor: theme.colorScheme.primary,
              smallSize: 8,
              child: const Icon(Icons.tune),
            ),
          ),
          Builder(
            builder: (c) => Padding(
              padding: const EdgeInsets.only(right: 12),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: () => Scaffold.of(c).openEndDrawer(),
                child: CircleAvatar(
                  radius: 17,
                  backgroundColor:
                      theme.colorScheme.primary.withValues(alpha: 0.16),
                  child: Icon(Icons.person,
                      size: 20, color: theme.colorScheme.primary),
                ),
              ),
            ),
          ),
        ],
        bottom: TabBar(
          controller: _tab,
          tabs: [for (final s in FeedSection.values) Tab(text: s.label)],
        ),
      ),
      body: TabBarView(
        controller: _tab,
        children: [for (final s in FeedSection.values) _FeedList(section: s)],
      ),
    );
  }
}

class _SearchPill extends StatelessWidget {
  const _SearchPill({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return InkWell(
      borderRadius: BorderRadius.circular(24),
      onTap: onTap,
      child: Container(
        height: 40,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          color: theme.colorScheme.surface,
          borderRadius: BorderRadius.circular(24),
        ),
        child: Row(
          children: [
            Icon(Icons.search,
                size: 20, color: theme.textTheme.bodySmall?.color),
            const SizedBox(width: 8),
            Text('Search games', style: theme.textTheme.bodyMedium),
          ],
        ),
      ),
    );
  }
}

class _FeedList extends ConsumerWidget {
  const _FeedList({required this.section});
  final FeedSection section;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(feedControllerProvider(section));
    final filter = ref.watch(feedFilterProvider(section));
    final theme = Theme.of(context);

    return state.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (e, _) => _Message(
        title: 'Something went wrong',
        body: e.toString().replaceFirst('Exception: ', ''),
        action: FilledButton(
          onPressed: () =>
              ref.read(feedControllerProvider(section).notifier).refresh(),
          child: const Text('Retry'),
        ),
      ),
      data: (items) {
        final visible = applyFeedFilter(items, filter, section);
        if (visible.isEmpty) {
          final filteredOut = items.isNotEmpty;
          return RefreshIndicator(
            onRefresh: () =>
                ref.read(feedControllerProvider(section).notifier).refresh(),
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                SizedBox(
                  height: MediaQuery.of(context).size.height * 0.6,
                  child: _Message(
                    title: filteredOut
                        ? 'No games match your filters'
                        : switch (section) {
                            FeedSection.deals => 'No live deals right now',
                            _ => 'Nothing here yet',
                          },
                    body: filteredOut
                        ? 'Loosen the filters to see more.'
                        : switch (section) {
                            FeedSection.deals =>
                              'Fresh prices land every few hours. '
                                  'Pull to refresh.',
                            _ =>
                              'The catalog refreshes daily. Pull down to '
                                  'check again.',
                          },
                    action: filteredOut
                        ? OutlinedButton(
                            onPressed: () => ref
                                .read(feedFilterProvider(section).notifier)
                                .state = const FeedFilter(),
                            child: const Text('Clear filters'),
                          )
                        : null,
                  ),
                ),
              ],
            ),
          );
        }
        final updatedAt =
            section == FeedSection.deals ? items.first.pricesUpdatedAt : null;
        return NotificationListener<ScrollNotification>(
          onNotification: (n) {
            if (n.metrics.pixels > n.metrics.maxScrollExtent - 500) {
              ref.read(feedControllerProvider(section).notifier).loadMore();
            }
            return false;
          },
          child: RefreshIndicator(
            onRefresh: () =>
                ref.read(feedControllerProvider(section).notifier).refresh(),
            child: ListView.separated(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
            itemCount: visible.length + (updatedAt != null ? 1 : 0),
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (context, i) {
              if (updatedAt != null && i == 0) {
                return Text(
                  'Prices updated ${timeAgo(updatedAt)}',
                  style: theme.textTheme.bodySmall,
                );
              }
              final item = visible[updatedAt != null ? i - 1 : i];
              return GameCard(item: item);
            },
            ),
          ),
        );
      },
    );
  }
}

class GameCard extends StatelessWidget {
  const GameCard({super.key, required this.item});
  final FeedItem item;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/game/${item.gameId}', extra: item),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // 16:9 art box: Steam/IGDB covers are landscape, so a square
            // box was cropping almost every title's art. Keep the box at
            // the art's own shape and give the text what's left.
            SizedBox(
              width: 150,
              height: 84, // 150 * 9/16 — true 16:9
              child: item.coverUrl == null
                  ? Container(
                      color: theme.colorScheme.surface,
                      child: const Icon(Icons.videogame_asset_outlined),
                    )
                  : Image.network(
                      item.coverUrl!,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => Container(
                        color: theme.colorScheme.surface,
                        child: const Icon(Icons.broken_image_outlined),
                      ),
                    ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleSmall
                          ?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 4),
                    if (item.isDeal)
                      _DealLine(item: item)
                    else
                      Row(
                        children: [
                          Text(
                            formatReleaseDate(item.releaseDate),
                            style: theme.textTheme.bodySmall,
                          ),
                          const Spacer(),
                          if (item.bestPrice != null)
                            Text(
                              '${item.estimated && item.bestPrice != 0 ? '~' : ''}'
                              '${formatPrice(item.bestPrice, item.currency)}',
                              style: theme.textTheme.titleSmall?.copyWith(
                                color: theme.colorScheme.primary,
                                fontWeight: FontWeight.w800,
                              ),
                            )
                          else
                            Text(
                              // TBA is only honest for a game that isn't
                              // out yet. For a released PC game, no price
                              // in our (thorough) PC coverage means it
                              // really isn't sold -> "Not on sale". For a
                              // console-only game we simply can't read
                              // its stores yet -> "Out now", no claim.
                              _unpricedLabel(item),
                              style: theme.textTheme.labelSmall?.copyWith(
                                color: theme.textTheme.bodySmall?.color,
                                fontWeight: FontWeight.w700,
                                letterSpacing: 0.5,
                              ),
                            ),
                        ],
                      ),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        if (item.reason != null)
                          Flexible(
                            child: _ReasonChip(
                              slug: item.reason!,
                              via: item.matchVia,
                              close: item.matchKind == 'close',
                            ),
                          ),
                        const Spacer(),
                        PlatformIcons(platforms: item.platforms),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A released game with no current price is "Not on sale"; TBA is reserved
/// for games that aren't out yet (or whose date we honestly don't know —
/// an unknown date on a listed game is treated as unreleased).
bool _isReleased(FeedItem item) {
  final d = item.releaseDate;
  return d != null && !d.isAfter(DateTime.now());
}

/// Label for a released-but-unpriced game. "Not on sale" is only claimed
/// where we would know (PC stores, which our pipeline reads); a
/// console-only game (e.g. GTA VI on PS5/Xbox) is simply "Out now" until
/// PlayStation/Xbox price sources are unlocked.
String _unpricedLabel(FeedItem item) {
  if (!_isReleased(item)) return 'TBA';
  return item.platforms.contains('pc') ? 'Not on sale' : 'Out now';
}

/// Compact taste marker: tiny spark + genre label. Replaces the
/// "Because you like X" sentence (founder note, M2.5).
/// Close matches render quietly — "Action · Soulslike" in muted text, no
/// spark — so an exact taste hit still stands out.
class _ReasonChip extends StatelessWidget {
  const _ReasonChip({required this.slug, this.via, this.close = false});
  final String slug;
  final String? via;
  final bool close;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (close) {
      final label = via == null
          ? labelForSlug(slug)
          : '${labelForSlug(slug)} · ${labelForSlug(via!)}';
      return Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: theme.textTheme.labelSmall?.copyWith(
          color: theme.textTheme.bodySmall?.color,
          fontWeight: FontWeight.w600,
        ),
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(Icons.auto_awesome, size: 13, color: theme.colorScheme.primary),
        const SizedBox(width: 4),
        Flexible(
          child: Text(
            labelForSlug(slug),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: theme.textTheme.labelSmall?.copyWith(
              color: theme.colorScheme.primary,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }
}

class _DealLine extends StatelessWidget {
  const _DealLine({required this.item});
  final FeedItem item;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Row(
      children: [
        Text(
          formatPrice(item.price),
          style: theme.textTheme.titleSmall?.copyWith(
            color: theme.colorScheme.primary,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(width: 8),
        if (item.retailPrice != null && item.retailPrice != item.price)
          Text(
            formatPrice(item.retailPrice),
            style: theme.textTheme.bodySmall
                ?.copyWith(decoration: TextDecoration.lineThrough),
          ),
        const Spacer(),
        if (item.discountPct != null && item.discountPct! > 0)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
            decoration: BoxDecoration(
              color: theme.colorScheme.primary.withValues(alpha: 0.16),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              '-${item.discountPct}%',
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.primary,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
      ],
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({required this.title, required this.body, this.action});
  final String title;
  final String body;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(title,
                style: theme.textTheme.titleMedium
                    ?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Text(body,
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyMedium),
            if (action != null) ...[const SizedBox(height: 16), action!],
          ],
        ),
      ),
    );
  }
}
