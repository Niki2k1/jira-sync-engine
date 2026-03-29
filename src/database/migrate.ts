import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrate } from "drizzle-orm/pg-core/async";
import type { PgAsyncDatabase } from "drizzle-orm/pg-core/async";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runMigrations(db: PgAsyncDatabase<any, any, any, any>): Promise<void> {
  const migrationsFolder = join(__dirname, "../drizzle");
  const migrations = readMigrationFiles({ migrationsFolder });
  await migrate(migrations, db, {
    migrationsFolder,
    migrationsSchema: "jira",
    migrationsTable: "__jira_migrations",
  });
}
