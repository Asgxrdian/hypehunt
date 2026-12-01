import 'package:flutter/material.dart';

class _InfoScaffold extends StatelessWidget {
  const _InfoScaffold({required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: children,
      ),
    );
  }
}

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const _InfoScaffold(
      title: 'Settings',
      children: [
        Card(
          child: ListTile(
            leading: Icon(Icons.dark_mode_outlined),
            title: Text('Theme'),
            subtitle: Text('Hyper Dark — more themes coming'),
          ),
        ),
        Card(
          child: ListTile(
            leading: Icon(Icons.notifications_outlined),
            title: Text('Notifications'),
            subtitle: Text('Arriving with the Alerts milestone'),
          ),
        ),
        Card(
          child: ListTile(
            leading: Icon(Icons.info_outline),
            title: Text('Version'),
            subtitle: Text('HyperHunt 0.2.0 (early build)'),
          ),
        ),
      ],
    );
  }
}

class PrivacyScreen extends StatelessWidget {
  const PrivacyScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return _InfoScaffold(
      title: 'Privacy',
      children: [
        Text('Draft — will be finalized before public launch.',
            style: theme.textTheme.labelSmall),
        const SizedBox(height: 12),
        Text('What we store', style: theme.textTheme.titleSmall),
        const SizedBox(height: 4),
        Text(
          'Your account email, the genres and platforms you pick, and '
          'your wishlist. That\'s what makes HyperHunt personal, and '
          'it\'s protected so only you can access it.',
          style: theme.textTheme.bodyMedium,
        ),
        const SizedBox(height: 16),
        Text('What we don\'t do', style: theme.textTheme.titleSmall),
        const SizedBox(height: 4),
        Text(
          'No ad tracking. No selling your data. No engagement tricks. '
          'HyperHunt exists to save you time and money — not to harvest '
          'your attention.',
          style: theme.textTheme.bodyMedium,
        ),
      ],
    );
  }
}

class ConductScreen extends StatelessWidget {
  const ConductScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return _InfoScaffold(
      title: 'Code of Conduct',
      children: [
        Text('Draft — will evolve as community features arrive.',
            style: theme.textTheme.labelSmall),
        const SizedBox(height: 12),
        Text(
          'HyperHunt is a tool for discovering games and saving money. '
          'Keep usernames respectful, don\'t attempt to abuse or '
          'disrupt the service, and treat fellow gamers the way you\'d '
          'want to be treated when community features launch.',
          style: theme.textTheme.bodyMedium,
        ),
      ],
    );
  }
}

/// HyperPro teaser (founder-requested placeholder). Constitution rule
/// stands: nothing for sale, no feature gates — the free app stays
/// complete. This page only marks the territory.
class ProScreen extends StatelessWidget {
  const ProScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(),
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ShaderMask(
                shaderCallback: (bounds) => LinearGradient(
                  colors: [
                    theme.colorScheme.primary,
                    theme.colorScheme.secondary,
                  ],
                ).createShader(bounds),
                child: const Icon(Icons.auto_awesome,
                    size: 64, color: Colors.white),
              ),
              const SizedBox(height: 16),
              ShaderMask(
                shaderCallback: (bounds) => LinearGradient(
                  colors: [
                    theme.colorScheme.primary,
                    theme.colorScheme.secondary,
                  ],
                ).createShader(bounds),
                child: Text(
                  'HyperPro',
                  style: theme.textTheme.headlineMedium?.copyWith(
                    fontWeight: FontWeight.w900,
                    color: Colors.white,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                'Extra power for serious hunters - coming later.\n'
                'The free app stays complete. Always.',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodyLarge,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
