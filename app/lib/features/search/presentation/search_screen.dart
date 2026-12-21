import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../core/utils/format.dart';
import '../../../core/widgets/platform_icons.dart';
import '../../home_feed/domain/feed_item.dart';
import '../../wishlist/presentation/wishlist_controller.dart';

/// One question: "find any game, fast." Results come from our catalog
/// plus RAWG search (which grows the catalog with every query).
class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({super.key});

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  final _controller = TextEditingController();
  Timer? _debounce;
  List<FeedItem> _results = const [];
  bool _loading = false;
  bool _searchedOnce = false;
  String? _error;

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _onChanged(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 450), () => _run(value));
  }

  Future<void> _run(String query) async {
    final q = query.trim();
    if (q.length < 2) {
      setState(() {
        _results = const [];
        _searchedOnce = false;
        _error = null;
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await Supabase.instance.client.functions
          .invoke('search-games', body: {'q': q});
      final data = Map<String, dynamic>.from(res.data as Map);
      final items = (data['results'] as List? ?? const [])
          .map((e) {
            final m = Map<String, dynamic>.from(e as Map);
            m['game_id'] = m['id'];
            return FeedItem.fromJson(m);
          })
          .toList();
      if (mounted) {
        setState(() {
          _results = items;
          _loading = false;
          _searchedOnce = true;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _searchedOnce = true;
          _error = 'Search isn\'t reachable right now. Try again.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final wishlisted = ref.watch(wishlistIdsProvider).valueOrNull ?? {};

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: Padding(
          padding: const EdgeInsets.only(right: 16),
          child: TextField(
            controller: _controller,
            autofocus: true,
            onChanged: _onChanged,
            textInputAction: TextInputAction.search,
            onSubmitted: _run,
            decoration: InputDecoration(
              hintText: 'Search any game…',
              isDense: true,
              filled: true,
              fillColor: theme.colorScheme.surface,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(24),
                borderSide: BorderSide.none,
              ),
              prefixIcon: const Icon(Icons.search, size: 20),
              suffixIcon: _controller.text.isEmpty
                  ? null
                  : IconButton(
                      icon: const Icon(Icons.close, size: 18),
                      onPressed: () {
                        _controller.clear();
                        _run('');
                      },
                    ),
            ),
          ),
        ),
      ),
      body: Builder(
        builder: (context) {
          if (_loading) {
            return const Center(child: CircularProgressIndicator());
          }
          if (_error != null) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Text(_error!, textAlign: TextAlign.center),
              ),
            );
          }
          if (!_searchedOnce) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.search,
                        size: 56,
                        color:
                            theme.colorScheme.primary.withValues(alpha: 0.8)),
                    const SizedBox(height: 16),
                    Text(
                      'Type a game\'s name — we\'ll search the whole '
                      'catalog, not just your feed.',
                      textAlign: TextAlign.center,
                      style: theme.textTheme.bodyMedium,
                    ),
                  ],
                ),
              ),
            );
          }
          if (_results.isEmpty) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Text(
                  'No games found for that — check the spelling?',
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyMedium,
                ),
              ),
            );
          }
          return ListView.separated(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
            itemCount: _results.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              final item = _results[i];
              final saved = wishlisted.contains(item.gameId);
              return Card(
                clipBehavior: Clip.antiAlias,
                child: ListTile(
                  onTap: () => context.push('/game/${item.gameId}'),
                  leading: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      // 16:9, same as the feed cards — cover art is
                      // landscape and must never be cropped to a square.
                      width: 96,
                      height: 54,
                      child: item.coverUrl == null
                          ? Container(
                              color: theme.colorScheme.surface,
                              child: const Icon(
                                  Icons.videogame_asset_outlined),
                            )
                          : Image.network(
                              item.coverUrl!,
                              fit: BoxFit.cover,
                              errorBuilder: (_, __, ___) => Container(
                                  color: theme.colorScheme.surface),
                            ),
                    ),
                  ),
                  title: Text(item.title,
                      maxLines: 1, overflow: TextOverflow.ellipsis),
                  subtitle: Row(
                    children: [
                      Text(formatReleaseDate(item.releaseDate),
                          style: theme.textTheme.bodySmall),
                      const SizedBox(width: 8),
                      PlatformIcons(platforms: item.platforms, size: 10),
                    ],
                  ),
                  trailing: IconButton(
                    tooltip:
                        saved ? 'Remove from wishlist' : 'Add to wishlist',
                    icon: Icon(
                      saved ? Icons.favorite : Icons.favorite_outline,
                      color: saved ? theme.colorScheme.primary : null,
                    ),
                    onPressed: () => ref
                        .read(wishlistIdsProvider.notifier)
                        .toggle(item.gameId),
                  ),
                ),
              );
            },
          );
        },
      ),
    );
  }
}
