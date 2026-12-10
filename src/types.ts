import type { PoolConfig } from "pg";
import type { PgAsyncDatabase } from "drizzle-orm/pg-core/async";

/**
 * Built-in extractor strategies for common Jira field shapes:
 * - 'direct'    — use the raw value as-is (strings, numbers, booleans)
 * - 'value'     — extract `.value` from a Jira option object `{ value: string }`
 * - 'accountId' — extract `.accountId` from a Jira user object
 */
export type BuiltinExtractor = "direct" | "value" | "accountId";

/**
 * Maps a Jira custom field ID to a canonical column name in the issues table.
 * Different Jira instances use different IDs for the same logical field; this
 * mapping lets each deployment configure its own IDs while targeting the same
 * stable column names.
 */
export type CustomFieldMapping = {
  /** Jira field key, e.g. "customfield_10108" */
  jiraFieldId: string;
  /** Target column on the issues table, e.g. "impact" */
  column: string;
  /** How to extract a scalar value from the raw Jira field payload */
  extract: BuiltinExtractor | ((raw: unknown) => unknown);
};

export type JiraSyncConfig = {
  jiraHost: string; // e.g. "mycompany.atlassian.net"
  /**
   * Base URL for API calls when it differs from the site. Scoped API tokens,
   * which service accounts require, only work through Atlassian's gateway:
   * "https://api.atlassian.com/ex/jira/{cloudId}". Default: `https://${jiraHost}`.
   */
  jiraApiBaseUrl?: string;
  jiraEmail: string;
  jiraApiToken: string;
  jiraWebhookSecret?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: PgAsyncDatabase<any, any>; // pass your existing drizzle instance
  databaseUrl?: string; // used only when `db` is not provided
  poolConfig?: PoolConfig;
  schema?: string; // DB schema name, default: 'jira'
  maxPostgresConnections?: number; // default: 10; ignored when `db` is provided
  backfillRelatedEntities?: boolean; // auto-ensure FK parents exist, default: true
  /**
   * Maps Jira custom field IDs to canonical issue columns.
   * Fields listed here are extracted into their own columns; all other
   * customfield_* keys fall through to the `custom_fields` JSONB bag.
   */
  customFieldMappings?: CustomFieldMapping[];
  /**
   * Additional Jira field names to include in JQL fetch requests beyond the
   * built-in set. Ignored when `customFieldMappings` is not provided (in which
   * case `*all` is used). Any `jiraFieldId` values in `customFieldMappings`
   * are automatically included.
   */
  additionalJqlFields?: string[];
  logger?: {
    debug: (obj: unknown, msg?: string) => void;
    error: (obj: unknown, msg?: string) => void;
  };
};

export type SyncBackfillParams = {
  jql?: string; // JQL filter e.g. "project = ABC AND updated >= -7d"
  maxResults?: number;
};

export type SyncResult = {
  synced: number;
  errors: number;
};

export type Sync = {
  issues?: SyncResult;
  comments?: SyncResult;
  worklogs?: SyncResult;
  changelog?: SyncResult;
};

// Jira Cloud webhook event structure
export type JiraWebhookEvent = {
  webhookEvent: string;
  timestamp: number;
  issue?: JiraIssuePayload;
  comment?: JiraCommentPayload;
  worklog?: JiraWorklogPayload;
  user?: JiraUserPayload;
  /**
   * Top-level changelog attached to `jira:issue_updated` / `jira:issue_created`
   * events. Author is the envelope-level `user` and timestamp is the envelope
   * `timestamp` — neither is repeated inside the changelog itself.
   */
  changelog?: {
    id: string;
    items: Array<{
      field: string;
      fieldtype?: string;
      from: string | null;
      fromString: string | null;
      to: string | null;
      toString: string | null;
    }>;
  };
};

export type JiraAttachmentPayload = {
  id: string;
  filename: string;
  author: { accountId: string; displayName: string };
  created: string;
  size: number;
  mimeType: string;
  content: string;
  thumbnail?: string;
};

export type JiraIssuePayload = {
  id: string;
  key: string;
  self: string;
  fields: {
    summary: string | null;
    status: { name: string } | null;
    issuetype: { name: string } | null;
    priority: { name: string } | null;
    assignee: { accountId: string; displayName: string; emailAddress?: string } | null;
    reporter: { accountId: string; displayName: string; emailAddress?: string } | null;
    project: {
      id: string;
      key: string;
      name: string;
      projectTypeKey?: string;
    };
    parent?: { id: string; key: string } | null;
    labels?: string[];
    components?: Array<{ id: string; name: string }>;
    customfield_10014?: string | null; // epic link
    customfield_10020?: Array<{ id: number; name: string }> | null; // sprint
    attachment?: JiraAttachmentPayload[];
    [key: string]: unknown;
  };
  changelog?: {
    id: string;
    items: Array<{
      field: string;
      fieldtype?: string;
      from: string | null;
      fromString: string | null;
      to: string | null;
      toString: string | null;
    }>;
  };
};

export type JiraCommentPayload = {
  id: string;
  self: string;
  author: { accountId: string; displayName: string; emailAddress?: string };
  body:
    | string
    | {
        type: string;
        version: number;
        content: unknown[];
      };
  created: string;
  updated: string;
  // issueId is not in the comment payload directly — it's resolved from the webhook URL
  issueId?: string;
};

export type JiraWorklogPayload = {
  id: string;
  self: string;
  author: { accountId: string; displayName: string; emailAddress?: string };
  comment?: string | { type: string; content: unknown[] };
  started: string;
  timeSpentSeconds: number;
  created: string;
  updated: string;
  issueId?: string;
};

export type JiraUserPayload = {
  accountId: string;
  displayName: string;
  emailAddress?: string;
};
