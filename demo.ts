/**
 * Demo script — run with:
 *   node --env-file=.env --import=tsx/esm demo.ts
 * or:
 *   npx tsx --env-file=.env demo.ts
 *
 * Required .env variables:
 *   JIRA_HOST        e.g. mycompany.atlassian.net  (no https://)
 *   JIRA_EMAIL       e.g. you@example.com
 *   JIRA_API_TOKEN   Jira Cloud API token
 *   DATABASE_URL     e.g. postgresql://user:pass@localhost:5432/mydb
 */

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { JiraSync } from "./src/index.ts";
import { runMigrations } from "./src/database/migrate.ts";

const { JIRA_HOST, JIRA_EMAIL, JIRA_API_TOKEN, DATABASE_URL } = process.env;

if (!JIRA_HOST || !JIRA_EMAIL || !JIRA_API_TOKEN || !DATABASE_URL) {
  throw new Error("Missing required env vars: JIRA_HOST, JIRA_EMAIL, JIRA_API_TOKEN, DATABASE_URL");
}

const pool = new Pool({ connectionString: DATABASE_URL });
const db = drizzle({ client: pool });

console.log("Running migrations…");
await runMigrations(db);

const sync = new JiraSync({
  jiraHost: JIRA_HOST.replace(/^https?:\/\//, ""),
  jiraEmail: JIRA_EMAIL,
  jiraApiToken: JIRA_API_TOKEN,
  db,
  backfillRelatedEntities: false,
  logger: {
    debug: (obj, msg) => console.log("[debug]", msg ?? "", obj),
    error: (obj, msg) => console.error("[error]", msg ?? "", obj),
  },
});

console.log("Starting backfill (last 7 days)…");
const result = await sync.syncBackfill({
  jql: "updated >= -7d ORDER BY updated DESC",
  maxResults: 100,
});

console.log("Backfill complete:");
console.log(
  `  Issues   — synced: ${result.issues?.synced ?? 0}, errors: ${result.issues?.errors ?? 0}`,
);
console.log(
  `  Comments — synced: ${result.comments?.synced ?? 0}, errors: ${result.comments?.errors ?? 0}`,
);
console.log(
  `  Worklogs — synced: ${result.worklogs?.synced ?? 0}, errors: ${result.worklogs?.errors ?? 0}`,
);

await sync.close();
