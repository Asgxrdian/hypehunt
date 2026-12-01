import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:hyperhunt/features/onboarding/presentation/taste_setup_screen.dart';
import 'package:hyperhunt/features/profile/data/supabase_profile_repository.dart';

import 'fakes.dart';

void main() {
  late FakeProfileRepository fake;

  Widget harness() {
    final router = GoRouter(
      initialLocation: '/onboarding',
      routes: [
        GoRoute(
          path: '/onboarding',
          builder: (context, state) => const TasteSetupScreen(),
        ),
        GoRoute(
          path: '/home',
          builder: (context, state) =>
              const Scaffold(body: Text('HOME', key: ValueKey('home'))),
        ),
      ],
    );
    return ProviderScope(
      overrides: [profileRepositoryProvider.overrideWithValue(fake)],
      child: MaterialApp.router(routerConfig: router),
    );
  }

  setUp(() => fake = FakeProfileRepository());

  testWidgets('chips toggle on and off', (tester) async {
    await tester.pumpWidget(harness());
    await tester.pumpAndSettle();

    final actionChip = find.byKey(const ValueKey('chip-action'));
    expect(tester.widget<FilterChip>(actionChip).selected, isFalse);
    await tester.tap(actionChip);
    await tester.pump();
    expect(tester.widget<FilterChip>(actionChip).selected, isTrue);
  });

  testWidgets('skip navigates home without writing preferences',
      (tester) async {
    await tester.pumpWidget(harness());
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('skip-button')));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('home')), findsOneWidget);
    expect(fake.calls, isEmpty);
  });

  testWidgets('three steps: finish saves slugs plus region',
      (tester) async {
    await tester.pumpWidget(harness());
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('chip-action')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('primary-button'))); // → 2
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('chip-pc')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('primary-button'))); // → 3
    await tester.pumpAndSettle();

    await tester.ensureVisible(find.byKey(const ValueKey('region-BR')));
    await tester.tap(find.byKey(const ValueKey('region-BR')));
    await tester.pump();
    await tester.ensureVisible(
        find.byKey(const ValueKey('primary-button')));
    await tester.tap(find.byKey(const ValueKey('primary-button'))); // Finish
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('home')), findsOneWidget);
    expect(fake.calls.single, contains('action'));
    expect(fake.calls.single, contains('pc'));
    expect(fake.calls.single, endsWith('|BR'));
  });
}
