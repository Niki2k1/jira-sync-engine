import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { JiraSync } from "../../src/jiraSync.ts";
import type { JiraSyncConfig } from "../../src/types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const TEST_DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://postgres:frozencloud-base-local@localhost:5433/jira-sync-engine";

export const TEST_WEBHOOK_SECRET = "test-webhook-secret-1234";

export const testConfig: JiraSyncConfig = {
  jiraHost: "mycompany.atlassian.net",
  jiraEmail: "test@example.com",
  jiraApiToken: "test-api-token",
  jiraWebhookSecret: TEST_WEBHOOK_SECRET,
  databaseUrl: TEST_DATABASE_URL,
  backfillRelatedEntities: false, // skip FK backfills in most tests
};

export async function runMigrations(): Promise<void> {
  const pool = new Pool({ connectionString: TEST_DATABASE_URL });
  const db = drizzle({ client: pool });
  try {
    await migrate(db, {
      migrationsFolder: join(__dirname, "../../drizzle"),
    });
  } finally {
    await pool.end();
  }
}

export function createTestJiraSync(configOverrides: Partial<JiraSyncConfig> = {}): JiraSync {
  return new JiraSync({ ...testConfig, ...configOverrides });
}
