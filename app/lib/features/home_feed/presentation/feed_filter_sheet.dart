import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/game_taxonomy.dart';
import '../domain/feed_filter.dart';
import '../domain/feed_item.dart';

/// One filter state per feed section, kept for the session.
final feedFilterProvider =
    StateProvider.family<FeedFilter, FeedSection>((ref, _) {
  return const FeedFilter();
});

Future<void> showFeedFilterSheet(
  BuildContext context,
  FeedSection section,
) {
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (_) => _FilterSheet(section: section),
  );
}

class _FilterSheet extends ConsumerWidget {
  const _FilterSheet({required this.section});
  final FeedSection section;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final filter = ref.watch(feedFilterProvider(section));
    final notifier = ref.read(feedFilterProvider(section).notifier);

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Text(
                  'Filter ${section.label}',
                  style: theme.textTheme.titleMedium
                      ?.copyWith(fontWeight: FontWeight.w800),
                ),
                const Spacer(),
                if (filter.isActive)
                  TextButton(
                    onPressed: () => notifier.state = const FeedFilter(),
                    child: const Text('Clear all'),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            Text('Sort by', style: theme.textTheme.labelLarge),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              children: [
                for (final sort in FeedSort.values)
                  ChoiceChip(
                    label: Text(sort.label),
                    selected: filter.sort == sort,
                    onSelected: (_) =>
                        notifier.state = filter.copyWith(sort: sort),
                  ),
              ],
            ),
            const SizedBox(height: 20),
            Text('Genres', style: theme.textTheme.labelLarge),
            const SizedBox(height: 8),
            Flexible(
              child: SingleChildScrollView(
                child: Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final g in kGenres)
                      FilterChip(
                        label: Text(g.label),
                        selected: filter.genres.contains(g.slug),
                        onSelected: (_) =>
                            notifier.state = filter.toggleGenre(g.slug),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: () => Navigator.of(context).pop(),
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(48),
              ),
              child: const Text('Done'),
            ),
          ],
        ),
      ),
    );
  }
}
