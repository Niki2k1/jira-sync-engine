import { boolean, integer, text, timestamp } from "drizzle-orm/pg-core";
import { jiraSchema } from "./issues.ts";

export const attachments = jiraSchema.table("attachments", {
  id: text("id").primaryKey(),
  issueId: text("issue_id").notNull(),
  issueKey: text("issue_key"),
  filename: text("filename"),
  mimeType: text("mime_type"),
  size: integer("size"),
  authorAccountId: text("author_account_id"),
  authorName: text("author_name"),
  contentUrl: text("content_url"),
  thumbnailUrl: text("thumbnail_url"),
  deleted: boolean("deleted").default(false),
  created: timestamp("created", { withTimezone: true }),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export type Attachment = typeof attachments.$inferSelect;
export type NewAttachment = typeof attachments.$inferInsert;
