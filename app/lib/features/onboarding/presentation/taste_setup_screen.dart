import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../core/constants/game_taxonomy.dart';
import '../../../core/constants/regions.dart';
import '../../home_feed/presentation/feed_controller.dart';
import '../../profile/presentation/profile_controller.dart';
import 'preference_chip_grid.dart';

/// Three-step taste picker: genres → platforms → region. Serves both
/// post-signup onboarding (skippable, lands on /home) and the profile's
/// Edit preferences (pops back on save). Region pre-selects from the
/// device locale so most users just tap Finish.
class TasteSetupScreen extends ConsumerStatefulWidget {
  const TasteSetupScreen({super.key, this.isEditing = false});

  final bool isEditing;

  @override
  ConsumerState<TasteSetupScreen> createState() => _TasteSetupScreenState();
}

class _TasteSetupScreenState extends ConsumerState<TasteSetupScreen> {
  final Set<String> _genres = {};
  final Set<String> _platforms = {};
  late String _region;
  String _savedRegion = 'US';
  int _step = 0;
  bool _prefilled = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _region = kIsWeb ? 'US' : regionFromLocale(Platform.localeName);
  }

  void _prefillFrom(
      List<String> genres, List<String> platforms, String region) {
    if (_prefilled) return;
    _genres.addAll(genres);
    _platforms.addAll(platforms);
    _savedRegion = region;
    if (widget.isEditing) _region = region;
    _prefilled = true;
  }

  void _leave() {
    if (widget.isEditing) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  Future<void> _finish() async {
    setState(() => _saving = true);
    final ok = await ref.read(profileControllerProvider.notifier)
        .savePreferences(
          favoriteGenres: _genres.toList(),
          favoritePlatforms: _platforms.toList(),
          region: _region,
        );
    if (!mounted) return;
    setState(() => _saving = false);
    if (ok) {
      if (_region != _savedRegion) {
        // New country: estimated (~) prices appear immediately via the
        // refresh below, while the server fetches REAL store prices in
        // the background. When each pass finishes, refresh the feed
        // again so real prices replace the estimates automatically — no
        // pull-to-refresh. The container outlives this screen, so the
        // late refreshes are safe after navigation.
        final container = ProviderScope.containerOf(context, listen: false);
        final fns = Supabase.instance.client.functions;
        fns
            .invoke('enrich-prices', body: {'region': _region})
            .whenComplete(() => container.invalidate(feedControllerProvider))
            .ignore();
        fns
            .invoke('enrich-console-prices')
            .whenComplete(() => container.invalidate(feedControllerProvider))
            .ignore();
        _savedRegion = _region;
      }
      // Preferences changed — every feed section re-ranks and re-prices.
      ref.invalidate(feedControllerProvider);
      _leave();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Couldn\'t save right now — you can retry from '
              'your profile any time.'),
        ),
      );
      if (!widget.isEditing) _leave();
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final profile = ref.watch(profileControllerProvider);
    profile.whenData(
      (data) => _prefillFrom(
        data.preferences.favoriteGenres,
        data.preferences.favoritePlatforms,
        data.preferences.region,
      ),
    );

    final titles = [
      'What do you like to play?',
      'Where do you play?',
      'Where do you game from?',
    ];
    final subtitles = [
      'Pick as many as you want — 3 to 5 works great.',
      'We\'ll emphasize games for your platforms.',
      'Sets your prices and currency. You can change it any time.',
    ];

    return Scaffold(
      appBar: AppBar(
        title: Text(
            widget.isEditing ? 'Edit preferences' : 'Step ${_step + 1} of 3'),
        leading: _step == 0
            ? (widget.isEditing ? BackButton(onPressed: _leave) : null)
            : BackButton(onPressed: () => setState(() => _step -= 1)),
        automaticallyImplyLeading: false,
        actions: [
          if (!widget.isEditing)
            TextButton(
              key: const ValueKey('skip-button'),
              onPressed: _saving ? null : _leave,
              child: const Text('Skip for now'),
            ),
        ],
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: ListView(
            children: [
              const SizedBox(height: 8),
              Text(
                titles[_step],
                style: theme.textTheme.headlineSmall
                    ?.copyWith(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 8),
              Text(subtitles[_step], style: theme.textTheme.bodyMedium),
              const SizedBox(height: 24),
              if (_step == 0)
                PreferenceChipGrid(
                  entries: kGenres,
                  selected: _genres,
                  onToggle: (slug) => setState(() {
                    _genres.contains(slug)
                        ? _genres.remove(slug)
                        : _genres.add(slug);
                  }),
                )
              else if (_step == 1)
                PreferenceChipGrid(
                  entries: kPlatforms,
                  selected: _platforms,
                  onToggle: (slug) => setState(() {
                    _platforms.contains(slug)
                        ? _platforms.remove(slug)
                        : _platforms.add(slug);
                  }),
                )
              else
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final r in kRegions)
                      ChoiceChip(
                        key: ValueKey('region-${r.code}'),
                        label: Text('${r.flag} ${r.label}'),
                        selected: _region == r.code,
                        onSelected: (_) =>
                            setState(() => _region = r.code),
                      ),
                  ],
                ),
              const SizedBox(height: 32),
              FilledButton(
                key: const ValueKey('primary-button'),
                onPressed: _saving
                    ? null
                    : _step < 2
                        ? () => setState(() => _step += 1)
                        : _finish,
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                ),
                child: _saving
                    ? const SizedBox(
                        height: 22,
                        width: 22,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(_step < 2
                        ? 'Continue'
                        : widget.isEditing
                            ? 'Save'
                            : 'Finish'),
              ),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
    );
  }
}
