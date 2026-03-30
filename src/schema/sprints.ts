import { integer, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const sprints = jiraSchema.table("sprints", {
  jiraId: integer("jira_id").primaryKey(),
  name: text("name").notNull(),
  state: text("state").notNull(), // 'active' | 'closed' | 'future'
  boardId: integer("board_id"),
  startDate: timestamp("start_date", { withTimezone: true }),
  endDate: timestamp("end_date", { withTimezone: true }),
  goal: text("goal"),
});

export type Sprint = typeof sprints.$inferSelect;
export type NewSprint = typeof sprints.$inferInsert;
