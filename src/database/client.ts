import { and, eq, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { PgAsyncDatabase } from "drizzle-orm/pg-core/async";

const CHUNK_SIZE = 250;
const MAX_PARALLEL_QUERIES = 5;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDB = PgAsyncDatabase<any, any>;

export class DatabaseClient {
  readonly db: AnyDB;

  constructor(db: AnyDB) {
    this.db = db;
  }

  async upsertMany<T extends Record<string, unknown>>(
    entries: T[],
    table: PgTable,
    conflictTarget: PgColumn,
  ): Promise<T[]> {
    if (entries.length === 0) return [];
    const chunks = chunkArray(entries, CHUNK_SIZE);
    const results: T[][] = [];
    for (const batch of chunkArray(chunks, MAX_PARALLEL_QUERIES)) {
      const batchResults = await Promise.all(
        batch.map((chunk) =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (this.db.insert(table) as any)
            .values(chunk)
            .onConflictDoUpdate({
              target: conflictTarget,
              set: buildUpdateSet(chunk[0] as Record<string, unknown>),
            })
            .returning(),
        ),
      );
      results.push(...batchResults.map((r) => r as T[]));
    }
    return results.flat();
  }

  async upsertManyWithTimestampProtection<T extends Record<string, unknown>>(
    entries: T[],
    table: PgTable,
    conflictTarget: PgColumn,
    lastSyncedAtCol: PgColumn,
    syncTimestamp: Date = new Date(),
  ): Promise<T[]> {
    if (entries.length === 0) return [];
    const chunks = chunkArray(entries, CHUNK_SIZE);
    const results: T[][] = [];
    for (const batch of chunkArray(chunks, MAX_PARALLEL_QUERIES)) {
      const batchResults = await Promise.all(
        batch.map((chunk) =>
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (this.db.insert(table) as any)
            .values(chunk.map((e) => ({ ...e, lastSyncedAt: syncTimestamp })))
            .onConflictDoUpdate({
              target: conflictTarget,
              set: buildUpdateSet({
                ...(chunk[0] as Record<string, unknown>),
                lastSyncedAt: syncTimestamp,
              }),
              setWhere: or(isNull(lastSyncedAtCol), lt(lastSyncedAtCol, syncTimestamp)),
            })
            .returning(),
        ),
      );
      results.push(...batchResults.map((r) => r as T[]));
    }
    return results.flat();
  }

  async findMissingIds(table: PgTable, idCol: PgColumn, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)];
    const chunks = chunkArray(unique, CHUNK_SIZE);
    const found = new Set<string>();
    for (const chunk of chunks) {
      const rows = (await this.db
        .select({ id: idCol })
        .from(table)
        .where(inArray(idCol, chunk))) as Array<{ id: string }>;
      for (const row of rows) found.add(row.id);
    }
    return unique.filter((id) => !found.has(id));
  }

  async softDelete(
    table: PgTable,
    idCol: PgColumn,
    id: string,
    syncTimestamp: Date = new Date(),
  ): Promise<boolean> {
    const result = await (this.db.update(table) as ReturnType<AnyDB["update"]>)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .set({ deleted: true, lastSyncedAt: syncTimestamp } as any)
      .where(sql`${idCol} = ${id}`)
      .returning();
    return result.length > 0;
  }

  /**
   * Soft-delete rows in a scope (e.g. one issue's comments) that are no longer
   * present in the live set fetched from Jira. The REST API only returns active
   * rows, so anything stored under `scopeId` whose id is absent from `liveIds`
   * was deleted in Jira and must be marked deleted locally — the poll path's
   * upsert alone can never detect this.
   *
   * Guards:
   * - Timestamp protection (`lastSyncedAt < syncTimestamp`) avoids clobbering a
   *   newer webhook write (e.g. a comment created after the poll snapshot).
   * - Already-deleted rows are skipped so we don't re-stamp them every poll.
   *
   * An empty `liveIds` means Jira returned no rows for the scope, so every
   * stored row in that scope is soft-deleted. Callers MUST only invoke this
   * after a clean, complete fetch — a partial fetch would delete live rows.
   */
  async softDeleteMissing(
    table: PgTable,
    idCol: PgColumn,
    scopeCol: PgColumn,
    scopeId: string,
    liveIds: string[],
    lastSyncedAtCol: PgColumn,
    deletedCol: PgColumn,
    syncTimestamp: Date = new Date(),
  ): Promise<number> {
    const conditions = [
      eq(scopeCol, scopeId),
      or(isNull(lastSyncedAtCol), lt(lastSyncedAtCol, syncTimestamp)),
      or(isNull(deletedCol), eq(deletedCol, false)),
    ];
    if (liveIds.length) conditions.push(notInArray(idCol, [...new Set(liveIds)]));
    const result = await (this.db.update(table) as ReturnType<AnyDB["update"]>)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .set({ deleted: true, lastSyncedAt: syncTimestamp } as any)
      .where(and(...conditions))
      .returning();
    return result.length;
  }
}

export function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function buildUpdateSet(sample: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.keys(sample).map((key) => [key, sql.raw(`excluded.${camelToSnake(key)}`)]),
  );
}

function camelToSnake(str: string): string {
  return str.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}
