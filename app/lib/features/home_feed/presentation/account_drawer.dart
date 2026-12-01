import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../auth/presentation/auth_controller.dart';
import '../../profile/presentation/profile_controller.dart';

/// The right-hand account panel: everything "tech related" lives here,
/// keeping the main surfaces pure content (founder note, M2.5).
class AccountDrawer extends ConsumerWidget {
  const AccountDrawer({super.key});

  void _go(BuildContext context, String route) {
    Navigator.of(context).pop(); // close the drawer first
    context.push(route);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final profile = ref.watch(profileControllerProvider);

    return Drawer(
      width: 300,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.horizontal(left: Radius.circular(24)),
      ),
      child: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
              child: Row(
                children: [
                  CircleAvatar(
                    radius: 24,
                    backgroundColor:
                        theme.colorScheme.primary.withValues(alpha: 0.16),
                    child:
                        Icon(Icons.person, color: theme.colorScheme.primary),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          profile.valueOrNull?.profile.username ?? 'Hunter',
                          style: theme.textTheme.titleSmall
                              ?.copyWith(fontWeight: FontWeight.w800),
                          overflow: TextOverflow.ellipsis,
                        ),
                        Text(
                          profile.valueOrNull?.profile.email ?? '',
                          style: theme.textTheme.bodySmall,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Divider(indent: 20, endIndent: 20),
            _Entry(
              icon: Icons.person_outline,
              label: 'Profile',
              onTap: () => _go(context, '/account'),
            ),
            _Entry(
              icon: Icons.tune,
              label: 'Preferences',
              onTap: () => _go(context, '/profile/edit'),
            ),
            _Entry(
              icon: Icons.auto_awesome,
              label: 'HyperPro',
              color: Theme.of(context).colorScheme.primary,
              onTap: () => _go(context, '/pro'),
            ),
            _Entry(
              icon: Icons.settings_outlined,
              label: 'Settings',
              onTap: () => _go(context, '/settings'),
            ),
            _Entry(
              icon: Icons.lock_outline,
              label: 'Privacy',
              onTap: () => _go(context, '/privacy'),
            ),
            _Entry(
              icon: Icons.handshake_outlined,
              label: 'Code of Conduct',
              onTap: () => _go(context, '/conduct'),
            ),
            const Spacer(),
            const Divider(indent: 20, endIndent: 20),
            _Entry(
              icon: Icons.logout,
              label: 'Sign out',
              color: Theme.of(context).colorScheme.error,
              onTap: () {
                Navigator.of(context).pop();
                ref.read(authControllerProvider.notifier).signOut();
              },
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
  }
}

class _Entry extends StatelessWidget {
  const _Entry({
    required this.icon,
    required this.label,
    required this.onTap,
    this.color,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: Icon(icon, color: color),
      title: Text(
        label,
        style: TextStyle(color: color, fontWeight: FontWeight.w600),
      ),
      onTap: onTap,
      dense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 24),
    );
  }
}
