import { boolean, jsonb, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const issues = jiraSchema.table("issues", {
  id: text("id").primaryKey(), // Jira internal issue ID (e.g. "10001")
  key: text("key").notNull(), // e.g. "PROJ-123"
  summary: text("summary"),
  status: text("status"),
  issueType: text("issue_type"),
  priority: text("priority"),
  assignee: text("assignee"), // accountId — not a hard FK
  reporter: text("reporter"), // accountId — not a hard FK
  projectKey: text("project_key"),
  projectId: text("project_id"),
  epicId: text("epic_id"), // parent epic ID
  sprintId: text("sprint_id"), // active sprint ID (first sprint from array)
  labels: jsonb("labels").$type<string[]>(),
  components: jsonb("components").$type<Array<{ id: string; name: string }>>(),
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>(),
  deleted: boolean("deleted").default(false),
  created: timestamp("created", { withTimezone: true }),
  updated: timestamp("updated", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Issue = typeof issues.$inferSelect;
export type NewIssue = typeof issues.$inferInsert;
