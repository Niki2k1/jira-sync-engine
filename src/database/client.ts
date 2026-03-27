import { inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const CHUNK_SIZE = 250;
const MAX_PARALLEL_QUERIES = 5;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDB = NodePgDatabase<any>;

export class DatabaseClient {
  readonly db: AnyDB;
  private pool: Pool;

  constructor(connectionString: string, maxConnections = 10) {
    this.pool = new Pool({
      connectionString,
      max: maxConnections,
    });
    this.db = drizzle({ client: this.pool }) as AnyDB;
  }

  async end(): Promise<void> {
    await this.pool.end();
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
}

function chunkArray<T>(arr: T[], size: number): T[][] {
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
