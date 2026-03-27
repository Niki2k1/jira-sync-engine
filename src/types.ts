import type { PoolConfig } from "pg";

export type JiraSyncConfig = {
  jiraHost: string; // e.g. "mycompany.atlassian.net"
  jiraEmail: string;
  jiraApiToken: string;
  jiraWebhookSecret?: string;
  databaseUrl?: string;
  poolConfig?: PoolConfig;
  schema?: string; // DB schema name, default: 'jira'
  maxPostgresConnections?: number; // default: 10
  backfillRelatedEntities?: boolean; // auto-ensure FK parents exist, default: true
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
};

// Jira Cloud webhook event structure
export type JiraWebhookEvent = {
  webhookEvent: string;
  timestamp: number;
  issue?: JiraIssuePayload;
  comment?: JiraCommentPayload;
  worklog?: JiraWorklogPayload;
  user?: JiraUserPayload;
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
    [key: string]: unknown;
  };
  changelog?: {
    items: Array<{
      field: string;
      fromString: string | null;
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
