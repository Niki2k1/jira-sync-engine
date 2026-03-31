import { boolean, integer, jsonb, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const issues = jiraSchema.table("issues", {
  id: text("id").primaryKey(), // Jira internal issue ID (e.g. "10001")
  key: text("key").notNull().unique(), // e.g. "PROJ-123"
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
  // Extended fields for portal/custom deployments — all nullable
  impact: text("impact"),
  urgency: text("urgency"),
  systemName: text("system_name"),
  orderNumber: text("order_number"),
  billingTarget: text("billing_target"),
  billingStatus: text("billing_status"),
  reporterField: text("reporter_field"),
  ownerId: text("owner_id"),
  timeEstimate: integer("time_estimate"), // seconds
  timeSpent: integer("time_spent"), // seconds
  dueDate: text("due_date"), // ISO date string e.g. "2026-04-15"
  parentKey: text("parent_key"), // e.g. "AFS-10"
  resolution: text("resolution"),
  isDone: boolean("is_done").notNull().default(false),
  statusCategoryColor: text("status_category_color"), // e.g. "green", "blue-grey"
  description: jsonb("description"), // Atlassian Document Format (ADF)
  deleted: boolean("deleted").default(false),
  created: timestamp("created", { withTimezone: true }),
  updated: timestamp("updated", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Issue = typeof issues.$inferSelect;
export type NewIssue = typeof issues.$inferInsert;
