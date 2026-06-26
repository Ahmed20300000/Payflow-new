// ── Financial display helpers ────────────────────────────────────────────────
// Privacy/compactness helpers for account & reference numbers. PayFlow shows
// only the LAST 9 characters of sender/beneficiary account numbers and transfer
// reference numbers in every READ-ONLY surface (tables, cards, prints/exports).
// Edit inputs keep the full value — never mask an editable field.
//
// Saudi receipts mix Arabic-Indic (٠-٩) and Persian (۰-۹) digit families and pad
// IBANs/refs with spaces or dashes, so we normalize digits to ASCII and drop
// separators before taking the tail. References can be alphanumeric, so we keep
// letters (we only strip whitespace/punctuation), never reducing to digits only.

// Map Arabic-Indic (U+0660–0669) and Persian/Eastern (U+06F0–06F9) digits to ASCII.
export function toAsciiDigits(input: string): string {
  if (!input) return '';
  return input.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    return String(code - 0x06f0);
  });
}

// Canonical form used both for matching (enrichment keys) and as the basis for
// masking: ASCII-normalized, alphanumeric only (drops spaces, dashes, etc).
export function normalizeAccount(value: string | null | undefined): string {
  return toAsciiDigits(value ?? '').replace(/[^0-9A-Za-z]/g, '');
}

// Return only the last `n` characters of a normalized account/reference value.
// "1702997039940" → "299703994". Shorter values are returned whole. Empty in →
// empty out (callers render their own "—" placeholder).
export function maskTail(value: string | null | undefined, n = 9): string {
  const cleaned = normalizeAccount(value);
  if (!cleaned) return '';
  return cleaned.length <= n ? cleaned : cleaned.slice(-n);
}

export const maskAccount = (value: string | null | undefined): string => maskTail(value, 9);
export const maskReference = (value: string | null | undefined): string => maskTail(value, 9);
