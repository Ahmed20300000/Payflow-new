import { getTableColumns, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

// Build an `onConflictDoUpdate({ set })` object that copies every column (except
// the omitted ones) from the proposed row (`excluded.*`). Reused across all the
// centralized financial tables so bulk-upsert "insert-or-update by id" stays DRY.
// `createdAt` is omitted by default so the original creation time is preserved
// on update; `id` is the conflict target and must not be in the set.
export function excludedSet(
  table: PgTable,
  omit: string[] = ["id", "createdAt"],
): Record<string, SQL> {
  const cols = getTableColumns(table);
  const set: Record<string, SQL> = {};
  for (const [key, col] of Object.entries(cols)) {
    if (omit.includes(key)) continue;
    set[key] = sql`excluded.${sql.identifier((col as { name: string }).name)}`;
  }
  return set;
}
