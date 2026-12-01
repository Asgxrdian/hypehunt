/// Tiny formatting helpers — no intl dependency needed yet.
const _months = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

String formatReleaseDate(DateTime? d) {
  if (d == null) return 'TBA';
  return '${_months[d.month - 1]} ${d.day}, ${d.year}';
}

const _currencySymbols = <String, String>{
  'USD': '\$', 'CAD': 'CA\$', 'AUD': 'A\$', 'NZD': 'NZ\$', 'MXN': 'MX\$',
  'EUR': '€', 'GBP': '£', 'JPY': '¥', 'CNY': '¥', 'KRW': '₩', 'INR': '₹',
  'BRL': 'R\$', 'ARS': 'ARS\$', 'PLN': 'zł', 'TRY': '₺', 'UAH': '₴',
  'ZAR': 'R', 'SEK': 'kr', 'NOK': 'kr', 'DKK': 'kr',
};

String formatPrice(double? p, [String currency = 'USD']) {
  if (p == null) return '—';
  if (p == 0) return 'FREE';
  final symbol = _currencySymbols[currency.toUpperCase()];
  final zeroDecimal = currency.toUpperCase() == 'JPY' ||
      currency.toUpperCase() == 'KRW';
  final num = zeroDecimal ? p.toStringAsFixed(0) : p.toStringAsFixed(2);
  return symbol != null ? '$symbol$num' : '$num ${currency.toUpperCase()}';
}

String timeAgo(DateTime? t) {
  if (t == null) return '';
  final diff = DateTime.now().difference(t);
  if (diff.inMinutes < 1) return 'just now';
  if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
  if (diff.inHours < 24) return '${diff.inHours}h ago';
  return '${diff.inDays}d ago';
}
