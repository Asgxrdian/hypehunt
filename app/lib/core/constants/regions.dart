/// Supported regions (Steam country codes). Curated major markets;
/// 'Other' falls back to US pricing. Display order = rough user volume.
class RegionEntry {
  const RegionEntry(this.code, this.label, this.flag);
  final String code;
  final String label;
  final String flag;
}

const kRegions = <RegionEntry>[
  RegionEntry('US', 'United States', '🇺🇸'),
  RegionEntry('CA', 'Canada', '🇨🇦'),
  RegionEntry('MX', 'Mexico', '🇲🇽'),
  RegionEntry('BR', 'Brazil', '🇧🇷'),
  RegionEntry('AR', 'Argentina', '🇦🇷'),
  RegionEntry('GB', 'United Kingdom', '🇬🇧'),
  RegionEntry('DE', 'Germany', '🇩🇪'),
  RegionEntry('FR', 'France', '🇫🇷'),
  RegionEntry('ES', 'Spain', '🇪🇸'),
  RegionEntry('IT', 'Italy', '🇮🇹'),
  RegionEntry('NL', 'Netherlands', '🇳🇱'),
  RegionEntry('PL', 'Poland', '🇵🇱'),
  RegionEntry('SE', 'Sweden', '🇸🇪'),
  RegionEntry('NO', 'Norway', '🇳🇴'),
  RegionEntry('TR', 'Türkiye', '🇹🇷'),
  RegionEntry('UA', 'Ukraine', '🇺🇦'),
  RegionEntry('JP', 'Japan', '🇯🇵'),
  RegionEntry('KR', 'South Korea', '🇰🇷'),
  RegionEntry('IN', 'India', '🇮🇳'),
  RegionEntry('AU', 'Australia', '🇦🇺'),
  RegionEntry('NZ', 'New Zealand', '🇳🇿'),
  RegionEntry('ZA', 'South Africa', '🇿🇦'),
];

String regionLabel(String code) {
  for (final r in kRegions) {
    if (r.code == code) return '${r.flag} ${r.label}';
  }
  return code;
}

/// Best-guess region from a device locale like "en_US" or "pt_BR".
String regionFromLocale(String localeName) {
  final parts = localeName.split(RegExp(r'[_-]'));
  if (parts.length >= 2) {
    final cc = parts.last.toUpperCase();
    if (kRegions.any((r) => r.code == cc)) return cc;
  }
  return 'US';
}
