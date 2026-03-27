import { integer, pgSchema, text } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const organizations = jiraSchema.table("organizations", {
  jiraId: integer("jira_id").primaryKey(),
  name: text("name").notNull(),
});

export type Organization = typeof organizations.$inferSelect;
export type NewOrganization = typeof organizations.$inferInsert;
