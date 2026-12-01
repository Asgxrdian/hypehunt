import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hyperhunt/features/profile/data/supabase_profile_repository.dart';
import 'package:hyperhunt/features/profile/presentation/profile_controller.dart';

import 'fakes.dart';

void main() {
  late FakeProfileRepository fake;
  late ProviderContainer container;

  setUp(() {
    fake = FakeProfileRepository();
    container = ProviderContainer(
      overrides: [profileRepositoryProvider.overrideWithValue(fake)],
    );
    addTearDown(container.dispose);
  });

  test('build loads profile and preferences together', () async {
    final data = await container.read(profileControllerProvider.future);
    expect(data.profile.email, 'a@test.dev');
    expect(data.preferences.isEmpty, isTrue);
    expect(data.preferences.region, 'US');
  });

  test('savePreferences writes slugs and region', () async {
    await container.read(profileControllerProvider.future);
    final ok = await container
        .read(profileControllerProvider.notifier)
        .savePreferences(
      favoriteGenres: ['action', 'indie'],
      favoritePlatforms: ['pc'],
      region: 'BR',
    );
    expect(ok, isTrue);
    expect(fake.calls, contains('updatePreferences:action,indie|pc|BR'));
    final state = container.read(profileControllerProvider).value!;
    expect(state.preferences.favoriteGenres, ['action', 'indie']);
    expect(state.preferences.region, 'BR');
  });

  test('savePreferences failure restores previous data', () async {
    await container.read(profileControllerProvider.future);
    fake.failNext = true;
    final ok = await container
        .read(profileControllerProvider.notifier)
        .savePreferences(
            favoriteGenres: ['action'], favoritePlatforms: [], region: 'US');
    expect(ok, isFalse);
    final state = container.read(profileControllerProvider);
    expect(state.hasValue, isTrue);
    expect(state.value!.preferences.isEmpty, isTrue);
  });

  test('saveUsername returns null on success and updates state', () async {
    await container.read(profileControllerProvider.future);
    final error = await container
        .read(profileControllerProvider.notifier)
        .saveUsername('phype');
    expect(error, isNull);
    expect(
      container.read(profileControllerProvider).value!.profile.username,
      'phype',
    );
  });
}
