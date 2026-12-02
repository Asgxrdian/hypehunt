import 'package:flutter/material.dart';

/// Tiny platform markers using the founder's icon art (lime, transparent
/// PNGs in assets/icons/). PC and mobile use Material glyphs tinted to
/// match. A game on every console (PC + PlayStation + Xbox + Switch —
/// phones don't count) collapses to a single globe.
class PlatformIcons extends StatelessWidget {
  const PlatformIcons({super.key, required this.platforms, this.size = 13});

  final List<String> platforms;
  final double size;

  static const _order = [
    'pc',
    'playstation',
    'xbox',
    'nintendo-switch',
    'mobile',
  ];

  /// Everything except mobile — on all of these, show the globe instead.
  static const _everywhere = {'pc', 'playstation', 'xbox', 'nintendo-switch'};

  static const _assets = {
    'playstation': 'assets/icons/platform_playstation.png',
    'xbox': 'assets/icons/platform_xbox.png',
    'nintendo-switch': 'assets/icons/platform_switch.png',
  };

  Widget? _iconFor(String slug, Color color) {
    final asset = _assets[slug];
    if (asset != null) {
      return Image.asset(
        asset,
        width: size + 4,
        height: size + 4,
        filterQuality: FilterQuality.medium,
        errorBuilder: (_, __, ___) =>
            Icon(Icons.videogame_asset_outlined, size: size + 3, color: color),
      );
    }
    switch (slug) {
      case 'pc':
        return Icon(Icons.monitor, size: size + 3, color: color);
      case 'mobile':
        return Icon(Icons.smartphone, size: size + 3, color: color);
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final color = Theme.of(context).colorScheme.primary;
    if (_everywhere.every(platforms.contains)) {
      return Icon(Icons.public, size: size + 3, color: color);
    }
    final ordered = _order.where(platforms.contains).toList();
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var i = 0; i < ordered.length; i++) ...[
          if (i > 0) const SizedBox(width: 6),
          _iconFor(ordered[i], color) ?? const SizedBox.shrink(),
        ],
      ],
    );
  }
}
