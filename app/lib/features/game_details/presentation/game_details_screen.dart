import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/config/env.dart';
import '../../../core/constants/game_taxonomy.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/platform_icons.dart';
import '../../wishlist/presentation/wishlist_controller.dart';
import '../domain/game_details.dart';
import 'game_details_controller.dart';

/// One question: "should I get this game, and where?"
class GameDetailsScreen extends ConsumerWidget {
  const GameDetailsScreen({super.key, required this.gameId});
  final String gameId;

  Future<void> _open(BuildContext context, String url) async {
    final ok = await launchUrl(
      Uri.parse(url),
      mode: LaunchMode.externalApplication,
    );
    if (!ok && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Couldn\'t open that link.')),
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final state = ref.watch(gameDetailsControllerProvider(gameId));

    final wishlisted =
        ref.watch(wishlistIdsProvider).valueOrNull?.contains(gameId) ?? false;

    return Scaffold(
      appBar: AppBar(
        actions: [
          IconButton(
            tooltip: wishlisted ? 'Remove from wishlist' : 'Add to wishlist',
            icon: Icon(
              wishlisted ? Icons.favorite : Icons.favorite_outline,
              color: wishlisted ? theme.colorScheme.primary : null,
            ),
            onPressed: () async {
              final ok = await ref
                  .read(wishlistIdsProvider.notifier)
                  .toggle(gameId);
              if (!ok && context.mounted) {
                ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                    content: Text('Couldn\'t update your wishlist.')));
              }
            },
          ),
        ],
      ),
      body: state.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(e.toString().replaceFirst('Exception: ', ''),
                    textAlign: TextAlign.center),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: () =>
                      ref.invalidate(gameDetailsControllerProvider(gameId)),
                  child: const Text('Retry'),
                ),
              ],
            ),
          ),
        ),
        data: (details) {
          final g = details.game;
          final links = storeLinksFor(g);
          return ListView(
            padding: const EdgeInsets.only(bottom: 32),
            children: [
              if (g.coverUrl != null)
                AspectRatio(
                  aspectRatio: 16 / 9,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      // Soft backdrop made from the art itself, so portrait
                      // covers aren't flanked by dead bars.
                      Image.network(
                        g.coverUrl!,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) =>
                            Container(color: theme.colorScheme.surface),
                      ),
                      ClipRect(
                        child: BackdropFilter(
                          filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
                          child: Container(
                            color: Colors.black.withValues(alpha: 0.35),
                          ),
                        ),
                      ),
                      // The full cover art, never cropped — the game's own
                      // title art stays visible (founder rule: our picture
                      // matches the official cover art).
                      Image.network(
                        g.coverUrl!,
                        fit: BoxFit.contain,
                        errorBuilder: (_, __, ___) => const SizedBox.shrink(),
                      ),
                    ],
                  ),
                ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      g.title,
                      style: theme.textTheme.headlineSmall
                          ?.copyWith(fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 6),
                    Row(
                      children: [
                        Text(formatReleaseDate(g.releaseDate),
                            style: theme.textTheme.bodyMedium),
                        const SizedBox(width: 10),
                        PlatformIcons(platforms: g.platforms, size: 15),
                        const Spacer(),
                        if (details.price != null && details.deals.isEmpty)
                          Text(
                            '${details.price!.estimated && details.price!.amount != 0 ? '~' : ''}'
                            '${formatPrice(details.price!.amount, details.price!.currency)}',
                            style: theme.textTheme.titleMedium?.copyWith(
                              color: theme.colorScheme.primary,
                              fontWeight: FontWeight.w800,
                            ),
                          )
                        else if (g.bestPrice != null && details.deals.isEmpty)
                          Text(
                            formatPrice(g.bestPrice),
                            style: theme.textTheme.titleMedium?.copyWith(
                              color: theme.colorScheme.primary,
                              fontWeight: FontWeight.w800,
                            ),
                          )
                        else if (details.deals.isEmpty)
                          Text(
                            // Same honesty rule as the feed: TBA only for
                            // games that aren't out yet; "Not on sale"
                            // only where we'd know (PC); console-only
                            // games are simply "Out now".
                            g.releaseDate == null ||
                                    g.releaseDate!.isAfter(DateTime.now())
                                ? 'TBA'
                                : (g.platforms.contains('pc')
                                    ? 'Not on sale'
                                    : 'Out now'),
                            style: theme.textTheme.labelMedium?.copyWith(
                              color: theme.textTheme.bodySmall?.color,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.5,
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final flag in g.flags)
                          if (kFlagLabels[flag] != null)
                            Chip(
                              label: Text(kFlagLabels[flag]!),
                              labelStyle: theme.textTheme.labelSmall?.copyWith(
                                color: theme.colorScheme.secondary,
                                fontWeight: FontWeight.w800,
                              ),
                              side: BorderSide(
                                  color: theme.colorScheme.secondary
                                      .withValues(alpha: 0.5)),
                              visualDensity: VisualDensity.compact,
                            ),
                        if (g.metacritic != null)
                          Chip(
                            label: Text('Metacritic ${g.metacritic}'),
                            visualDensity: VisualDensity.compact,
                          ),
                        // Headline genres (server profile; falls back to
                        // the raw genre list for rows not yet profiled).
                        for (final slug in (g.mainGenres.isNotEmpty
                            ? g.mainGenres
                            : g.genres))
                          Chip(
                            label: Text(labelForSlug(slug)),
                            visualDensity: VisualDensity.compact,
                          ),
                        // Subgenres / styles, quieter so they read as detail.
                        for (final slug in g.subgenres)
                          Chip(
                            label: Text(labelForSlug(slug)),
                            labelStyle: theme.textTheme.labelSmall?.copyWith(
                              color: theme.textTheme.bodySmall?.color,
                            ),
                            backgroundColor: Colors.transparent,
                            side: BorderSide(
                              color: theme.dividerColor.withValues(alpha: 0.6),
                            ),
                            visualDensity: VisualDensity.compact,
                          ),
                        // Honesty: guessed genres say so.
                        if (g.genresEstimated &&
                            (g.mainGenres.isNotEmpty ||
                                g.subgenres.isNotEmpty ||
                                g.genres.isNotEmpty))
                          Chip(
                            label: const Text('Estimated'),
                            labelStyle: theme.textTheme.labelSmall?.copyWith(
                              color: theme.textTheme.bodySmall?.color,
                              fontStyle: FontStyle.italic,
                            ),
                            backgroundColor: Colors.transparent,
                            side: BorderSide(
                              color: theme.dividerColor.withValues(alpha: 0.6),
                            ),
                            visualDensity: VisualDensity.compact,
                          ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        Expanded(
                          child: FilledButton.tonalIcon(
                            onPressed: () => _open(
                              context,
                              g.trailerUrl ??
                                  youtubeTrailerSearchUrl(g.title),
                            ),
                            icon: const Icon(Icons.play_arrow),
                            label: Text(g.trailerUrl != null
                                ? 'Watch trailer'
                                : 'Find trailer'),
                          ),
                        ),
                        if (g.website != null) ...[
                          const SizedBox(width: 10),
                          IconButton.filledTonal(
                            tooltip: 'Official website',
                            onPressed: () => _open(context, g.website!),
                            icon: const Icon(Icons.language),
                          ),
                        ],
                      ],
                    ),
                    if (g.screenshots.isNotEmpty) ...[
                      const SizedBox(height: 20),
                      SizedBox(
                        height: 150,
                        child: ListView.separated(
                          scrollDirection: Axis.horizontal,
                          itemCount: g.screenshots.length,
                          separatorBuilder: (_, __) =>
                              const SizedBox(width: 10),
                          itemBuilder: (_, i) => ClipRRect(
                            borderRadius: BorderRadius.circular(12),
                            child: Image.network(
                              g.screenshots[i],
                              width: 256,
                              fit: BoxFit.cover,
                              errorBuilder: (_, __, ___) => Container(
                                width: 256,
                                color: theme.colorScheme.surface,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                    if (g.description != null &&
                        g.description!.isNotEmpty) ...[
                      const SizedBox(height: 20),
                      Text('About',
                          style: theme.textTheme.titleMedium
                              ?.copyWith(fontWeight: FontWeight.w700)),
                      const SizedBox(height: 8),
                      _ExpandableText(text: g.description!),
                    ],
                    const SizedBox(height: 24),
                    Text(
                      'Current deals',
                      style: theme.textTheme.titleMedium
                          ?.copyWith(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 8),
                    if (details.deals.isEmpty)
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Text(
                            'No live deals for this game right now. '
                            'Prices refresh every few hours.',
                            style: theme.textTheme.bodyMedium,
                          ),
                        ),
                      )
                    else ...[
                      for (final deal in details.deals)
                        _DealRow(
                          deal: deal,
                          // Resolved server-side at tap time: CheapShark
                          // deal ids rotate when prices change, so a
                          // stored link can strand users on cheapshark.com
                          // instead of the store the card promised.
                          onOpen: () => _open(context,
                              '${Env.supabaseUrl}/functions/v1/open-deal?id=${deal.id}'),
                        ),
                      const SizedBox(height: 4),
                      Text(
                        'Prices updated ${timeAgo(details.deals.first.fetchedAt)}',
                        style: theme.textTheme.bodySmall,
                      ),
                    ],
                    if (links.isNotEmpty) ...[
                      const SizedBox(height: 24),
                      Text(
                        'Find it on your platform',
                        style: theme.textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final link in links)
                            ActionChip(
                              avatar: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: PlatformIcons(
                                  platforms: [link.platformSlug],
                                  size: 11,
                                ),
                              ),
                              label: Text(link.label),
                              onPressed: () => _open(context, link.url),
                            ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      if (g.storeLinks.isEmpty)
                        Text(
                          'Opens the store\'s own search for this title.',
                          style: theme.textTheme.bodySmall,
                        ),
                    ],
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _ExpandableText extends StatefulWidget {
  const _ExpandableText({required this.text});
  final String text;

  @override
  State<_ExpandableText> createState() => _ExpandableTextState();
}

class _ExpandableTextState extends State<_ExpandableText> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final long = widget.text.length > 300;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          widget.text,
          maxLines: _expanded ? null : 5,
          overflow: _expanded ? null : TextOverflow.ellipsis,
          style: theme.textTheme.bodyMedium?.copyWith(height: 1.45),
        ),
        if (long)
          TextButton(
            onPressed: () => setState(() => _expanded = !_expanded),
            child: Text(_expanded ? 'Show less' : 'Read more'),
          ),
      ],
    );
  }
}

class _DealRow extends StatelessWidget {
  const _DealRow({required this.deal, required this.onOpen});
  final GameDeal deal;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: ListTile(
        leading: deal.storeIconUrl == null
            ? const Icon(Icons.storefront_outlined)
            : Image.network(
                deal.storeIconUrl!,
                width: 28,
                height: 28,
                errorBuilder: (_, __, ___) =>
                    const Icon(Icons.storefront_outlined),
              ),
        title: Text(deal.storeName ?? 'Store'),
        subtitle: Row(
          children: [
            Text(
              formatPrice(deal.price),
              style: theme.textTheme.titleSmall?.copyWith(
                color: theme.colorScheme.primary,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(width: 8),
            if (deal.retailPrice != deal.price)
              Text(
                formatPrice(deal.retailPrice),
                style: theme.textTheme.bodySmall
                    ?.copyWith(decoration: TextDecoration.lineThrough),
              ),
            const SizedBox(width: 8),
            if (deal.discountPct > 0)
              Text(
                '-${deal.discountPct}%',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.primary,
                  fontWeight: FontWeight.w800,
                ),
              ),
          ],
        ),
        trailing: FilledButton.tonal(
          onPressed: onOpen,
          child: const Text('Get deal'),
        ),
      ),
    );
  }
}
