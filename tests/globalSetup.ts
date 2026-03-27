import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://postgres:frozencloud-base-local@localhost:5433/jira-sync-engine";

export async function setup() {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const db = drizzle({ client: pool });
  try {
    await migrate(db, {
      migrationsFolder: join(__dirname, "../drizzle"),
    });
  } finally {
    await pool.end();
  }
}
