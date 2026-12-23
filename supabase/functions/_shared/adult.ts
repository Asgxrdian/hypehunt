// SINGLE source of truth for the adult-title filter (Constitution:
// adult content is filtered at EVERY ingestion point).
//
// This is the exact word list of the founder-approved adult_title_gate
// DB migration (regex \m(...)\M, i.e. whole words) — including `taboo`,
// added after "Taboo University Book Two" slipped in through the deals
// feed. Before this module, four functions carried their own near-copies
// of the regex and ALL of them lacked `taboo`, and refresh-deals had no
// title filter at all: shared here so the list can never drift again.
// The DB BEFORE-INSERT gate (awaiting founder approval) stays the last
// line of defense; this is the layer in front of it.
//
// Word boundaries mirror Postgres \m...\M, so "Sussex", "Essex" and
// "Middlesex" pass while "XXX" or "Taboo ..." are blocked. Parity is
// exact for ASCII letters, digits, underscore and punctuation (word
// chars: JS [A-Za-z0-9_], PG [[:alnum:]_]). One measured divergence:
// next to NON-ASCII letters ("tabooé") JS sees a boundary and blocks
// where PG under a UTF-8 ctype would not — PG's word-chars are a
// superset of JS's, so this layer can only over-block relative to the
// DB gate, never leak (PG side reasoned, not executed in tests).

export const BLOCKED_TITLE = /\b(sex|sexual|porn|hentai|nsfw|xxx|ecchi|erotic|futa|taboo)\b/i;

export function isAdultTitle(title: unknown): boolean {
  return BLOCKED_TITLE.test(String(title ?? ""));
}
