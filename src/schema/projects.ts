import { pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const projects = jiraSchema.table("projects", {
  id: text("id").primaryKey(), // Jira project ID
  key: text("key").notNull(), // e.g. "PROJ"
  name: text("name"),
  projectType: text("project_type"), // e.g. "software", "business"
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
