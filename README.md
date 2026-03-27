# jira-sync-engine

Syncs Jira Cloud data (issues, comments, worklogs) into PostgreSQL. Supports real-time webhook ingestion and batch backfill via JQL.

## Installation

```bash
npm install jira-sync-engine pg
```

## Quick start

```ts
import { JiraSync, runMigrations } from "jira-sync-engine";

// Run once to create the `jira` schema and tables
await runMigrations(process.env.DATABASE_URL);

const sync = new JiraSync({
  jiraHost: "mycompany.atlassian.net",
  jiraEmail: "you@example.com",
  jiraApiToken: process.env.JIRA_API_TOKEN,
  databaseUrl: process.env.DATABASE_URL,
});

// Backfill issues updated in the last 7 days
const result = await sync.syncBackfill({
  jql: "updated >= -7d ORDER BY updated DESC",
});
console.log(result);
// { issues: { synced: 42, errors: 0 }, comments: { synced: 310, errors: 0 }, worklogs: { synced: 8, errors: 0 } }

await sync.close();
```

## Configuration

```ts
type JiraSyncConfig = {
  jiraHost: string; // e.g. "mycompany.atlassian.net"
  jiraEmail: string;
  jiraApiToken: string;
  jiraWebhookSecret?: string; // required for webhook verification
  databaseUrl?: string;
  maxPostgresConnections?: number; // default: 10
  backfillRelatedEntities?: boolean; // auto-upsert FK parents (users/projects), default: true
  logger?: {
    debug: (obj: unknown, msg?: string) => void;
    error: (obj: unknown, msg?: string) => void;
  };
};
```

## Webhooks

Register a webhook in Jira Cloud pointing to your endpoint, then call `processWebhook` with the raw request body and the `X-Hub-Signature` header value:

```ts
// Express example
app.post("/jira/webhook", express.raw({ type: "*/*" }), async (req, res) => {
  await sync.processWebhook(req.body, req.headers["x-hub-signature"] as string);
  res.sendStatus(200);
});
```

Supported events: `jira:issue_created`, `jira:issue_updated`, `jira:issue_deleted`, `comment_created`, `comment_updated`, `comment_deleted`, `worklog_created`, `worklog_updated`, `worklog_deleted`.

## Backfill

```ts
// Sync all issues in a project
await sync.syncIssues({ jql: "project = MYPROJ ORDER BY updated DESC" });

// Sync comments and worklogs for specific issue IDs
await sync.syncComments(["10001", "10002"]);
await sync.syncWorklogs(["10001", "10002"]);

// Or sync everything at once (issues → then their comments and worklogs)
await sync.syncBackfill({ jql: "project = MYPROJ" });
```

## Querying synced data

The Drizzle schema tables are exported so you can query with your own Drizzle instance:

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { issues, comments, worklogs } from "jira-sync-engine";
import { eq } from "drizzle-orm";

const db = drizzle(pool);

const openIssues = await db.select().from(issues).where(eq(issues.status, "In Progress"));

const issueComments = await db.select().from(comments).where(eq(comments.issueId, "10001"));
```

### Schema

All tables live in the `jira` PostgreSQL schema.

| Table      | Key columns                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `issues`   | `id`, `key`, `summary`, `status`, `issueType`, `priority`, `assignee`, `reporter`, `projectKey`, `labels`, `components`, `deleted`, `created`, `updated`, `lastSyncedAt` |
| `comments` | `id`, `issueId`, `author`, `body`, `deleted`, `created`, `updated`, `lastSyncedAt`                                                                                       |
| `worklogs` | `id`, `issueId`, `author`, `timeSpentSeconds`, `comment`, `started`, `deleted`, `created`, `updated`, `lastSyncedAt`                                                     |
| `users`    | `accountId`, `displayName`, `email`, `lastSyncedAt`                                                                                                                      |
| `projects` | `id`, `key`, `name`, `projectType`, `lastSyncedAt`                                                                                                                       |

Soft-deleted records have `deleted = true` and are retained in the database.

## Acknowledgements

Inspired by [stripe-sync-engine](https://github.com/supabase/stripe-sync-engine) by Supabase, which pioneered the pattern of syncing third-party API data into PostgreSQL via webhooks and batch backfill. Licensed under Apache 2.0.

## Development

```bash
vp install   # install dependencies
vp test      # run tests
vp pack      # build
vp run demo  # run the demo script against a real Jira instance (requires .env)
```
