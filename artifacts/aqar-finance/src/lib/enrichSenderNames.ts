// ── Sender-name enrichment ───────────────────────────────────────────────────
// Many imported receipts/expenses have an account number but a blank sender
// name. If ANY record carries a name for that same account, backfill the blanks.
// Pure & generic so it works for TransferReceipts (senderName/senderAccount) and
// Expenses (contractor/senderAccount). Callers persist the result through their
// own store (never mutate in place).

import { normalizeAccount } from './financialDisplay';

export function enrichSenderNames<T>(
  rows: T[],
  accountKey: keyof T,
  nameKey: keyof T,
): { rows: T[]; filled: number } {
  // account → first non-empty name seen for it.
  const byAccount = new Map<string, string>();
  for (const r of rows) {
    const acct = normalizeAccount(String(r[accountKey] ?? ''));
    const name = String(r[nameKey] ?? '').trim();
    if (acct && name && !byAccount.has(acct)) byAccount.set(acct, name);
  }

  let filled = 0;
  const out = rows.map((r) => {
    const name = String(r[nameKey] ?? '').trim();
    if (name) return r; // already has a name
    const acct = normalizeAccount(String(r[accountKey] ?? ''));
    if (!acct) return r; // nothing to match on
    const found = byAccount.get(acct);
    if (!found) return r;
    filled++;
    return { ...r, [nameKey]: found };
  });

  return { rows: out, filled };
}
