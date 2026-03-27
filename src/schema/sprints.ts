import { integer, pgSchema, text } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const sprints = jiraSchema.table("sprints", {
  jiraId: integer("jira_id").primaryKey(),
  name: text("name").notNull(),
  state: text("state").notNull(), // 'active' | 'closed' | 'future'
  boardId: integer("board_id"),
});

export type Sprint = typeof sprints.$inferSelect;
export type NewSprint = typeof sprints.$inferInsert;
