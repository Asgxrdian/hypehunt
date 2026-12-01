import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/account/presentation/info_screens.dart';
import '../../features/auth/data/supabase_auth_repository.dart';
import '../../features/auth/presentation/auth_screens.dart';
import '../../features/auth/presentation/forgot_password_screen.dart';
import '../../features/game_details/presentation/game_details_screen.dart';
import '../../features/home_feed/presentation/home_screen.dart';
import '../../features/onboarding/presentation/taste_setup_screen.dart';
import '../../features/profile/presentation/profile_screen.dart';
import '../../features/search/presentation/search_screen.dart';
import '../../features/wishlist/presentation/wishlist_screen.dart';

/// Auth-aware router. M2.5 navigation (founder decision): bottom bar is
/// Home + Wishlist only; search lives in the top bar, Deals lives inside
/// Home, and everything account/tech-related opens from the avatar's
/// side panel.
final routerProvider = Provider<GoRouter>((ref) {
  final authListenable = ValueNotifier<bool>(
    ref.read(authRepositoryProvider).currentUser != null,
  );
  ref
    ..onDispose(authListenable.dispose)
    ..listen(authStateChangesProvider, (_, next) {
      authListenable.value = next.valueOrNull != null;
    });

  return GoRouter(
    initialLocation: '/home',
    refreshListenable: authListenable,
    redirect: (context, state) {
      final loggedIn = authListenable.value;
      final location = state.matchedLocation;
      final onAuthSurface =
          location == '/welcome' || location.startsWith('/auth');

      if (!loggedIn && !onAuthSurface) return '/welcome';
      if (loggedIn && onAuthSurface) return '/home';
      return null;
    },
    routes: [
      GoRoute(
        path: '/welcome',
        builder: (context, state) => const WelcomeScreen(),
      ),
      GoRoute(
        path: '/auth/sign-up',
        builder: (context, state) => const SignUpScreen(),
      ),
      GoRoute(
        path: '/auth/sign-in',
        builder: (context, state) => const SignInScreen(),
      ),
      GoRoute(
        path: '/auth/forgot-password',
        builder: (context, state) => const ForgotPasswordScreen(),
      ),
      GoRoute(
        path: '/onboarding',
        builder: (context, state) => const TasteSetupScreen(),
      ),
      GoRoute(
        path: '/profile/edit',
        builder: (context, state) => const TasteSetupScreen(isEditing: true),
      ),
      GoRoute(
        path: '/game/:id',
        builder: (context, state) =>
            GameDetailsScreen(gameId: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/search',
        builder: (context, state) => const SearchScreen(),
      ),
      GoRoute(
        path: '/account',
        builder: (context, state) => const ProfileScreen(),
      ),
      GoRoute(
        path: '/pro',
        builder: (context, state) => const ProScreen(),
      ),
      GoRoute(
        path: '/settings',
        builder: (context, state) => const SettingsScreen(),
      ),
      GoRoute(
        path: '/privacy',
        builder: (context, state) => const PrivacyScreen(),
      ),
      GoRoute(
        path: '/conduct',
        builder: (context, state) => const ConductScreen(),
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => _HyperShell(shell: shell),
        branches: [
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/home',
                builder: (context, state) => const HomeScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/wishlist',
                builder: (context, state) => const WishlistScreen(),
              ),
            ],
          ),
        ],
      ),
    ],
  );
});

class _HyperShell extends StatelessWidget {
  const _HyperShell({required this.shell});
  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: shell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: shell.currentIndex,
        onDestinationSelected: shell.goBranch,
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), label: 'Home'),
          NavigationDestination(
            icon: Icon(Icons.favorite_outline),
            label: 'Wishlist',
          ),
        ],
      ),
    );
  }
}

