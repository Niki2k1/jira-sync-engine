import { pgSchema, text, timestamp } from "drizzle-orm/pg-core";

export const jiraSchema = pgSchema("jira");

export const users = jiraSchema.table("users", {
  accountId: text("account_id").primaryKey(),
  displayName: text("display_name"),
  email: text("email"),
  avatarUrl: text("avatar_url"), // 48x48 avatar URL
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
