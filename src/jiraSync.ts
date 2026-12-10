import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, isNull, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Version3Client } from "jira.js";
import type { Version3Models } from "jira.js/version3";
import { Pool } from "pg";
import { chunkArray, DatabaseClient } from "./database/client.ts";
import { applyCustomFieldMappings, buildJqlFields } from "./fieldExtractors.ts";
import {
  attachments,
  changelog,
  comments,
  issueLinks,
  issueOrganizations,
  issues,
  issueSprints,
  organizations,
  projects,
  sprints,
  users,
  worklogs,
} from "./schema/index.ts";
import type {
  Changelog,
  Comment,
  Issue,
  IssueLink,
  IssueOrganization,
  NewAttachment,
  NewChangelog,
  NewComment,
  NewIssue,
  NewIssueLink,
  NewIssueOrganization,
  NewIssueSprint,
  NewOrganization,
  NewProject,
  NewSprint,
  NewUser,
  NewWorklog,
  Organization,
  Project,
  Sprint,
  User,
  Worklog,
} from "./schema/index.ts";
import type {
  CustomFieldMapping,
  JiraCommentPayload,
  JiraIssuePayload,
  JiraSyncConfig,
  JiraWebhookEvent,
  JiraWorklogPayload,
  Sync,
  SyncBackfillParams,
  SyncResult,
} from "./types.ts";

const DEFAULT_MAX_RESULTS = 1000;
const CONCURRENT_ISSUE_SYNCS = 10;

// Service Desk customer + paged-response shapes (servicedeskapi isn't covered
// by the Version3Client, so these calls go through a small raw-fetch helper).
interface JsmCustomer {
  accountId: string;
  displayName?: string;
  emailAddress?: string;
}
interface JsmPagedResponse<T> {
  values?: T[];
  isLastPage?: boolean;
  size?: number;
  start?: number;
  limit?: number;
}

export class JiraSync {
  readonly config: JiraSyncConfig;
  readonly client: Version3Client;
  readonly db: DatabaseClient;
  private pool: Pool | null = null;
  // Orgs whose membership we've already linked this process — avoids refetching
  // the same customer roster on every poll.
  private readonly orgMembersSynced = new Set<number>();

  private get apiBaseUrl(): string {
    return (this.config.jiraApiBaseUrl ?? `https://${this.config.jiraHost}`).replace(/\/+$/, "");
  }

  constructor(config: JiraSyncConfig) {
    this.config = config;
    this.client = new Version3Client({
      host: this.apiBaseUrl,
      authentication: {
        basic: {
          email: config.jiraEmail,
          apiToken: config.jiraApiToken,
        },
      },
    });
    if (config.db) {
      this.db = new DatabaseClient(config.db);
    } else {
      const databaseUrl = config.databaseUrl ?? process.env.DATABASE_URL ?? "";
      this.pool = new Pool({ connectionString: databaseUrl, max: config.maxPostgresConnections });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.db = new DatabaseClient(drizzle({ client: this.pool }) as any);
    }
  }

  async close(): Promise<void> {
    await this.pool?.end();
  }

  // ---------------------------------------------------------------------------
  // Webhook flow
  // ---------------------------------------------------------------------------

  async processWebhook(payload: Buffer, signature: string): Promise<void> {
    if (!this.config.jiraWebhookSecret) {
      throw new Error("jiraWebhookSecret is required for webhook verification");
    }
    const expected = createHmac("sha256", this.config.jiraWebhookSecret)
      .update(payload)
      .digest("hex");
    const expectedBuf = Buffer.from(expected, "hex");
    const receivedBuf = Buffer.from(signature.replace(/^sha256=/, ""), "hex");
    if (expectedBuf.length !== receivedBuf.length || !timingSafeEqual(expectedBuf, receivedBuf)) {
      throw new Error("Webhook signature verification failed");
    }
    const event = JSON.parse(payload.toString("utf-8")) as JiraWebhookEvent;
    return this.processEvent(event);
  }

  async processEvent(event: JiraWebhookEvent): Promise<void> {
    const timestamp = new Date(event.timestamp ?? Date.now());
    switch (event.webhookEvent) {
      case "jira:issue_created":
      case "jira:issue_updated":
        if (event.issue) {
          await this.upsertIssues([event.issue], false, timestamp);
        }
        if (event.issue && event.changelog) {
          await this.upsertChangelogFromWebhook(event, timestamp);
        }
        break;
      case "jira:issue_deleted":
        if (event.issue) {
          await this.db.softDelete(issues, issues.id, event.issue.id, timestamp);
        }
        break;
      case "comment_created":
      case "comment_updated":
        if (event.comment) {
          await this.upsertComments([event.comment], false, timestamp);
        }
        break;
      case "comment_deleted":
        if (event.comment) {
          await this.db.softDelete(comments, comments.id, event.comment.id, timestamp);
        }
        break;
      case "worklog_created":
      case "worklog_updated":
        if (event.worklog) {
          await this.upsertWorklogs([event.worklog], false, timestamp);
        }
        break;
      case "worklog_deleted":
        if (event.worklog) {
          await this.db.softDelete(worklogs, worklogs.id, event.worklog.id, timestamp);
        }
        break;
      default:
        this.config.logger?.debug({ webhookEvent: event.webhookEvent }, "Unhandled webhook event");
    }
  }

  // ---------------------------------------------------------------------------
  // Backfill flow
  // ---------------------------------------------------------------------------

  async syncBackfill(params?: SyncBackfillParams): Promise<Sync> {
    const issueResult = await this.syncIssues(params);
    const commentResult = await this.syncComments();
    const worklogResult = await this.syncWorklogs();
    const changelogResult = await this.syncChangelog();
    return {
      issues: issueResult,
      comments: commentResult,
      worklogs: worklogResult,
      changelog: changelogResult,
    };
  }

  async syncIssues(params?: SyncBackfillParams): Promise<SyncResult> {
    const jql = params?.jql ?? "ORDER BY updated DESC";
    const maxResults = params?.maxResults ?? DEFAULT_MAX_RESULTS;
    const fields = buildJqlFields(this.config.customFieldMappings, this.config.additionalJqlFields);
    let nextPageToken: string | undefined;
    let synced = 0;
    let errors = 0;
    do {
      try {
        const page = await this.client.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost({
          jql,
          maxResults,
          fields,
          nextPageToken,
        });
        const rawIssues = page.issues ?? [];
        if (this.config.backfillRelatedEntities ?? true) {
          const userIds = rawIssues.flatMap(
            (i) =>
              [i.fields.assignee?.accountId, i.fields.reporter?.accountId].filter(
                Boolean,
              ) as string[],
          );
          const projectKeys = [
            ...new Set(
              rawIssues
                .map((i) => (i.fields as Record<string, any>)["project"]?.key)
                .filter(Boolean) as string[],
            ),
          ];
          await Promise.all([this.backfillUsers(userIds), this.backfillProjects(projectKeys)]);
        }
        await this.upsertSprintsFromApiIssues(rawIssues);
        const rows = rawIssues.map((i) => apiIssueToNewIssue(i, this.config.customFieldMappings));
        await this.db.upsertManyWithTimestampProtection(
          rows,
          issues,
          issues.id,
          issues.lastSyncedAt,
          new Date(),
        );
        await this.upsertIssueSprintsFromApiIssues(rawIssues);
        await this.upsertOrganizationsFromApiIssues(rawIssues);
        await this.upsertIssueLinksFromIssues(rawIssues);
        await this.upsertAttachmentsFromApiIssues(rawIssues, new Date());
        synced += rows.length;
        nextPageToken = page.nextPageToken;
        if (rows.length === 0) break;
      } catch (err) {
        this.config.logger?.error({ nextPageToken, err }, "Fetch/upsert error");
        errors++;
        break;
      }
    } while (nextPageToken);
    return { synced, errors };
  }

  async syncComments(issueIds?: string[]): Promise<SyncResult> {
    const ids: string[] =
      issueIds ??
      (
        (await this.db.db
          .select({ id: issues.id })
          .from(issues)
          .where(or(eq(issues.deleted, false), isNull(issues.deleted)))) as Array<{ id: string }>
      ).map((r) => r.id);

    let synced = 0;
    let errors = 0;
    for (const batch of chunkArray(ids, CONCURRENT_ISSUE_SYNCS)) {
      const results = await Promise.allSettled(
        batch.map((issueId: string) => this.syncCommentsForIssue(issueId)),
      );
      for (const r of results) {
        if (r.status === "fulfilled") {
          synced += r.value.synced;
          errors += r.value.errors;
        } else {
          this.config.logger?.error({ err: r.reason }, "Failed to sync comments for issue");
          errors++;
        }
      }
    }
    return { synced, errors };
  }

  private async syncCommentsForIssue(issueId: string): Promise<SyncResult> {
    // Single timestamp captured before the fetch: upserts and the deletion
    // reconciliation share it, and it gives the timestamp-protection guard a
    // stable cutoff so a comment created by a webhook after this point is not
    // mistaken for one missing from the (older) API snapshot.
    const syncedAt = new Date();
    const liveIds: string[] = [];
    const result = await this.fetchAndUpsert(
      (startAt) =>
        this.client.issueComments.getComments({
          issueIdOrKey: issueId,
          startAt,
          maxResults: DEFAULT_MAX_RESULTS,
        }) as Promise<Version3Models.PageOfComments>,
      async (page) => {
        const raw = (page.comments ?? []).map((c) => apiCommentToNewComment(c, issueId));
        for (const c of raw) if (c.id) liveIds.push(c.id);
        await this.upsertCommentsRaw(raw, syncedAt);
        return raw.length;
      },
      (page) => ({
        startAt: (page.startAt ?? 0) + (page.comments?.length ?? 0),
        total: page.total ?? 0,
        count: page.comments?.length ?? 0,
      }),
    );

    // Only reconcile deletions when the whole comment list was fetched cleanly.
    // The Jira REST API returns only live comments, so anything stored for this
    // issue but absent from `liveIds` was deleted in Jira. A partial fetch
    // (errors > 0) yields an incomplete `liveIds`, which would wrongly delete
    // live comments — so skip reconciliation in that case.
    if (result.errors === 0) {
      const removed = await this.db.softDeleteMissing(
        comments,
        comments.id,
        comments.issueId,
        issueId,
        liveIds,
        comments.lastSyncedAt,
        comments.deleted,
        syncedAt,
      );
      if (removed > 0) {
        this.config.logger?.debug(
          { issueId, removed },
          "Soft-deleted comments no longer present in Jira",
        );
      }
    }
    return result;
  }

  async syncWorklogs(issueIds?: string[]): Promise<SyncResult> {
    const ids: string[] =
      issueIds ??
      (
        (await this.db.db
          .select({ id: issues.id })
          .from(issues)
          .where(or(eq(issues.deleted, false), isNull(issues.deleted)))) as Array<{ id: string }>
      ).map((r) => r.id);

    let synced = 0;
    let errors = 0;
    for (const batch of chunkArray(ids, CONCURRENT_ISSUE_SYNCS)) {
      const results = await Promise.allSettled(
        batch.map((issueId: string) =>
          this.fetchAndUpsert(
            (startAt) =>
              this.client.issueWorklogs.getIssueWorklog({
                issueIdOrKey: issueId,
                startAt,
                maxResults: DEFAULT_MAX_RESULTS,
              }) as Promise<Version3Models.PageOfWorklogs>,
            async (page) => {
              const raw = (page.worklogs ?? []).map((w) => apiWorklogToNewWorklog(w, issueId));
              await this.upsertWorklogsRaw(raw, new Date());
              return raw.length;
            },
            (page) => ({
              startAt: (page.startAt ?? 0) + (page.worklogs?.length ?? 0),
              total: page.total ?? 0,
              count: page.worklogs?.length ?? 0,
            }),
          ),
        ),
      );
      for (const r of results) {
        if (r.status === "fulfilled") {
          synced += r.value.synced;
          errors += r.value.errors;
        } else {
          this.config.logger?.error({ err: r.reason }, "Failed to sync worklogs for issue");
          errors++;
        }
      }
    }
    return { synced, errors };
  }

  /**
   * Sync the full changelog for every issue (or the given subset) by calling
   * `getIssue` with `expand=changelog` and flattening each history into rows.
   *
   * Idempotent: re-syncing the same history overwrites existing rows because
   * `id` is derived from `"${historyId}-${itemIndex}"`.
   */
  async syncChangelog(issueIds?: string[]): Promise<SyncResult> {
    const ids: string[] =
      issueIds ??
      (
        (await this.db.db
          .select({ id: issues.id })
          .from(issues)
          .where(or(eq(issues.deleted, false), isNull(issues.deleted)))) as Array<{ id: string }>
      ).map((r) => r.id);

    let synced = 0;
    let errors = 0;
    for (const batch of chunkArray(ids, CONCURRENT_ISSUE_SYNCS)) {
      const results = await Promise.allSettled(
        batch.map(async (issueId: string) => {
          const issue = (await this.client.issues.getIssue({
            issueIdOrKey: issueId,
            expand: "changelog",
          })) as Version3Models.Issue & {
            changelog?: { histories?: Version3Models.Changelog[] };
          };
          const histories = issue.changelog?.histories ?? [];
          const rows = flattenChangelogHistories(histories, issueId, issue.key ?? null);
          if (rows.length > 0) {
            await this.upsertChangelogRaw(rows, new Date());
          }
          return rows.length;
        }),
      );
      for (const r of results) {
        if (r.status === "fulfilled") {
          synced += r.value;
        } else {
          this.config.logger?.error({ err: r.reason }, "Failed to sync changelog for issue");
          errors++;
        }
      }
    }
    return { synced, errors };
  }

  // ---------------------------------------------------------------------------
  // Upsert methods (called by both webhook + backfill flows)
  // ---------------------------------------------------------------------------

  async upsertIssues(
    rawIssues: JiraIssuePayload[],
    backfill = false,
    timestamp = new Date(),
  ): Promise<Issue[]> {
    if (rawIssues.length === 0) return [];

    if (backfill && (this.config.backfillRelatedEntities ?? true)) {
      const userIds = extractUserIds(rawIssues);
      const projectIds = extractProjectIds(rawIssues);
      await Promise.all([this.backfillUsers(userIds), this.backfillProjects(projectIds)]);
    }

    await this.upsertSprintsFromWebhookIssues(rawIssues);

    const rows: NewIssue[] = rawIssues.map((i) =>
      webhookIssueToNewIssue(i, this.config.customFieldMappings),
    );
    const result = (await this.db.upsertManyWithTimestampProtection(
      rows,
      issues,
      issues.id,
      issues.lastSyncedAt,
      timestamp,
    )) as Issue[];

    await this.upsertIssueSprintsFromWebhookIssues(rawIssues);
    await this.upsertOrganizationsFromWebhookIssues(rawIssues);
    await this.upsertIssueLinksFromIssues(rawIssues);
    await this.upsertAttachmentsFromWebhookIssues(rawIssues, timestamp);

    return result;
  }

  async upsertComments(
    rawComments: JiraCommentPayload[],
    _backfill = false,
    timestamp = new Date(),
  ): Promise<Comment[]> {
    if (rawComments.length === 0) return [];
    const rows: NewComment[] = rawComments.map((c) => webhookCommentToNewComment(c));
    return this.upsertCommentsRaw(rows, timestamp) as Promise<Comment[]>;
  }

  async upsertWorklogs(
    rawWorklogs: JiraWorklogPayload[],
    _backfill = false,
    timestamp = new Date(),
  ): Promise<Worklog[]> {
    if (rawWorklogs.length === 0) return [];
    const rows: NewWorklog[] = rawWorklogs.map((w) => webhookWorklogToNewWorklog(w));
    return this.upsertWorklogsRaw(rows, timestamp);
  }

  /**
   * Persist the changelog items attached to a `jira:issue_updated` /
   * `jira:issue_created` webhook event.
   *
   * Author and timestamp come from the event envelope (`event.user`,
   * `event.timestamp`) since the items themselves don't carry them.
   */
  async upsertChangelogFromWebhook(
    event: JiraWebhookEvent,
    timestamp = new Date(),
  ): Promise<Changelog[]> {
    if (!event.issue || !event.changelog) return [];
    const rows = webhookChangelogToRows(event);
    if (rows.length === 0) return [];
    return this.upsertChangelogRaw(rows, timestamp);
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private async upsertChangelogRaw(rows: NewChangelog[], timestamp: Date): Promise<Changelog[]> {
    return this.db.upsertManyWithTimestampProtection(
      rows,
      changelog,
      changelog.id,
      changelog.lastSyncedAt,
      timestamp,
    ) as Promise<Changelog[]>;
  }

  private async upsertCommentsRaw(rows: NewComment[], timestamp: Date): Promise<Comment[]> {
    return this.db.upsertManyWithTimestampProtection(
      rows,
      comments,
      comments.id,
      comments.lastSyncedAt,
      timestamp,
    ) as Promise<Comment[]>;
  }

  private async upsertWorklogsRaw(rows: NewWorklog[], timestamp: Date): Promise<Worklog[]> {
    return this.db.upsertManyWithTimestampProtection(
      rows,
      worklogs,
      worklogs.id,
      worklogs.lastSyncedAt,
      timestamp,
    ) as Promise<Worklog[]>;
  }

  private async upsertAttachmentsFromApiIssues(
    rawIssues: Version3Models.Issue[],
    timestamp: Date,
  ): Promise<void> {
    const rows: NewAttachment[] = [];
    for (const issue of rawIssues) {
      const attachmentList = (issue.fields as Record<string, any>)["attachment"] as
        | any[]
        | undefined;
      if (!attachmentList?.length) continue;
      for (const a of attachmentList) {
        rows.push({
          id: String(a.id),
          issueId: issue.id,
          issueKey: issue.key ?? null,
          filename: a.filename ?? null,
          mimeType: a.mimeType ?? null,
          size: a.size ?? null,
          authorAccountId: a.author?.accountId ?? null,
          authorName: a.author?.displayName ?? null,
          contentUrl: a.content ?? null,
          thumbnailUrl: a.thumbnail ?? null,
          deleted: false,
          created: a.created ? new Date(a.created) : null,
          lastSyncedAt: null,
        });
      }
    }
    if (rows.length > 0) {
      await this.db.upsertManyWithTimestampProtection(
        rows,
        attachments,
        attachments.id,
        attachments.lastSyncedAt,
        timestamp,
      );
    }
  }

  private async upsertAttachmentsFromWebhookIssues(
    rawIssues: JiraIssuePayload[],
    timestamp: Date,
  ): Promise<void> {
    const rows: NewAttachment[] = [];
    for (const issue of rawIssues) {
      const attachmentList = issue.fields.attachment;
      if (!attachmentList?.length) continue;
      for (const a of attachmentList) {
        rows.push({
          id: String(a.id),
          issueId: issue.id,
          issueKey: issue.key ?? null,
          filename: a.filename ?? null,
          mimeType: a.mimeType ?? null,
          size: a.size ?? null,
          authorAccountId: a.author?.accountId ?? null,
          authorName: a.author?.displayName ?? null,
          contentUrl: a.content ?? null,
          thumbnailUrl: a.thumbnail ?? null,
          deleted: false,
          created: a.created ? new Date(a.created) : null,
          lastSyncedAt: null,
        });
      }
    }
    if (rows.length > 0) {
      await this.db.upsertManyWithTimestampProtection(
        rows,
        attachments,
        attachments.id,
        attachments.lastSyncedAt,
        timestamp,
      );
    }
  }

  private async backfillUsers(accountIds: string[]): Promise<void> {
    if (accountIds.length === 0) return;
    const missing = await this.db.findMissingIds(users, users.accountId, accountIds);
    if (missing.length === 0) return;
    const fetched = await Promise.allSettled(
      missing.map((id) => this.client.users.getUser({ accountId: id })),
    );
    const rows: NewUser[] = fetched
      .filter((r): r is PromiseFulfilledResult<Version3Models.User> => r.status === "fulfilled")
      .map((r) => ({
        accountId: r.value.accountId ?? "",
        displayName: r.value.displayName ?? null,
        email: r.value.emailAddress ?? null,
        avatarUrl: r.value.avatarUrls?.["48x48"] ?? null,
        lastSyncedAt: new Date(),
      }));
    if (rows.length > 0) {
      await this.db.upsertMany(rows, users, users.accountId);
    }
  }

  private async backfillProjects(projectKeys: string[]): Promise<void> {
    if (projectKeys.length === 0) return;
    const missing = await this.db.findMissingIds(projects, projects.key, projectKeys);
    if (missing.length === 0) return;
    const fetched = await Promise.allSettled(
      missing.map((key) => this.client.projects.getProject({ projectIdOrKey: key })),
    );
    const rows: NewProject[] = fetched
      .filter((r): r is PromiseFulfilledResult<Version3Models.Project> => r.status === "fulfilled")
      .map((r) => ({
        id: r.value.id ?? "",
        key: r.value.key ?? "",
        name: r.value.name ?? null,
        projectType: r.value.projectTypeKey ?? null,
        lastSyncedAt: new Date(),
      }));
    if (rows.length > 0) {
      await this.db.upsertMany(rows, projects, projects.id);
    }
  }

  // ---------------------------------------------------------------------------
  // Sprint helpers
  // ---------------------------------------------------------------------------

  private sprintFieldId(): string | undefined {
    return this.config.customFieldMappings?.find((m) => m.column === "_sprint")?.jiraFieldId;
  }

  private orgFieldId(): string | undefined {
    return this.config.customFieldMappings?.find((m) => m.column === "_organizations")?.jiraFieldId;
  }

  private static extractSprintRecord(s: Record<string, unknown>): NewSprint {
    return {
      jiraId: s.id as number,
      name: s.name as string,
      state: s.state as string,
      boardId: (s.boardId as number) ?? null,
      startDate: s.startDate ? new Date(s.startDate as string) : null,
      endDate: s.endDate ? new Date(s.endDate as string) : null,
      goal: (s.goal as string) ?? null,
    };
  }

  private async upsertSprintsFromApiIssues(rawIssues: Version3Models.Issue[]): Promise<void> {
    const sprintField = this.sprintFieldId() ?? "customfield_10020";
    const seen = new Map<number, NewSprint>();
    for (const issue of rawIssues) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sprintArr = (issue.fields as Record<string, any>)[sprintField];
      if (Array.isArray(sprintArr)) {
        for (const s of sprintArr) {
          if (s?.id != null && s?.name != null && s?.state != null) {
            seen.set(s.id, JiraSync.extractSprintRecord(s));
          }
        }
      }
    }
    if (seen.size > 0) {
      await this.db.upsertMany([...seen.values()], sprints, sprints.jiraId);
    }
  }

  private async upsertSprintsFromWebhookIssues(rawIssues: JiraIssuePayload[]): Promise<void> {
    const sprintField = this.sprintFieldId() ?? "customfield_10020";
    const seen = new Map<number, NewSprint>();
    for (const issue of rawIssues) {
      const sprintArr = issue.fields[sprintField] as
        | Array<Record<string, unknown>>
        | null
        | undefined;
      if (Array.isArray(sprintArr)) {
        for (const s of sprintArr) {
          if (s?.id != null && s?.name != null && s?.state != null) {
            seen.set(s.id as number, JiraSync.extractSprintRecord(s));
          }
        }
      }
    }
    if (seen.size > 0) {
      await this.db.upsertMany([...seen.values()], sprints, sprints.jiraId);
    }
  }

  /**
   * Sync the issue→sprint junction rows from API-shaped issues.
   *
   * Must be called *after* the issues themselves have been upserted, since
   * `issue_sprints.issue_key` FKs to `issues.key`. Sprint *records* are
   * upserted separately by {@link upsertSprintsFromApiIssues} (called earlier
   * so the `issues.sprint_id` FK can resolve).
   */
  private async upsertIssueSprintsFromApiIssues(rawIssues: Version3Models.Issue[]): Promise<void> {
    const sprintField = this.sprintFieldId() ?? "customfield_10020";
    const joinRows: NewIssueSprint[] = [];
    for (const issue of rawIssues) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sprintArr = (issue.fields as Record<string, any>)[sprintField];
      if (Array.isArray(sprintArr)) {
        for (const s of sprintArr) {
          if (s?.id != null && s?.name != null && s?.state != null) {
            joinRows.push({ issueKey: issue.key, sprintId: s.id });
          }
        }
      }
    }
    await this.syncSprintJoinRows(
      joinRows,
      rawIssues.map((i) => i.key),
    );
  }

  private async upsertIssueSprintsFromWebhookIssues(rawIssues: JiraIssuePayload[]): Promise<void> {
    const sprintField = this.sprintFieldId() ?? "customfield_10020";
    const joinRows: NewIssueSprint[] = [];
    for (const issue of rawIssues) {
      const sprintArr = issue.fields[sprintField] as
        | Array<Record<string, unknown>>
        | null
        | undefined;
      if (Array.isArray(sprintArr)) {
        for (const s of sprintArr) {
          if (s?.id != null && s?.name != null && s?.state != null) {
            joinRows.push({ issueKey: issue.key, sprintId: s.id as number });
          }
        }
      }
    }
    await this.syncSprintJoinRows(
      joinRows,
      rawIssues.map((i) => i.key),
    );
  }

  /**
   * Replace the issue→sprint membership for the given issues.
   *
   * Always called with the *full* list of issue keys we just processed (even
   * those whose sprint array was empty), so that issues removed from every
   * sprint correctly clear their junction rows.
   */
  private async syncSprintJoinRows(joinRows: NewIssueSprint[], issueKeys: string[]): Promise<void> {
    const uniqueIssueKeys = [...new Set(issueKeys)];
    for (const key of uniqueIssueKeys) {
      await this.db.db.delete(issueSprints).where(eq(issueSprints.issueKey, key));
    }
    if (joinRows.length > 0) {
      await this.db.db.insert(issueSprints).values(joinRows).onConflictDoNothing();
    }
  }

  // ---------------------------------------------------------------------------
  // Organization helpers
  // ---------------------------------------------------------------------------

  private async upsertOrganizationsFromApiIssues(rawIssues: Version3Models.Issue[]): Promise<void> {
    const orgField = this.orgFieldId();
    if (!orgField) return;
    const orgRows: NewOrganization[] = [];
    const joinRows: NewIssueOrganization[] = [];
    for (const issue of rawIssues) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const orgs = (issue.fields as Record<string, any>)[orgField];
      if (!Array.isArray(orgs)) continue;
      for (const org of orgs) {
        if (org?.id != null && org?.name != null) {
          orgRows.push({ jiraId: org.id, name: org.name });
          joinRows.push({ issueKey: issue.key, organizationId: org.id });
        }
      }
    }
    await this.syncOrgJoinRows(orgRows, joinRows);
    if (this.config.backfillRelatedEntities ?? true) {
      await this.linkOrganizationMembers([...new Set(orgRows.map((o) => o.jiraId))]);
    }
  }

  private async upsertOrganizationsFromWebhookIssues(rawIssues: JiraIssuePayload[]): Promise<void> {
    const orgField = this.orgFieldId();
    if (!orgField) return;
    const orgRows: NewOrganization[] = [];
    const joinRows: NewIssueOrganization[] = [];
    for (const issue of rawIssues) {
      const orgs = issue.fields[orgField] as Array<{ id: number; name: string }> | null | undefined;
      if (!Array.isArray(orgs)) continue;
      for (const org of orgs) {
        if (org?.id != null && org?.name != null) {
          orgRows.push({ jiraId: org.id, name: org.name });
          joinRows.push({ issueKey: issue.key, organizationId: org.id });
        }
      }
    }
    await this.syncOrgJoinRows(orgRows, joinRows);
  }

  private async syncOrgJoinRows(
    orgRows: NewOrganization[],
    joinRows: NewIssueOrganization[],
  ): Promise<void> {
    const uniqueOrgs = [...new Map(orgRows.map((o) => [o.jiraId, o])).values()];
    if (uniqueOrgs.length > 0) {
      await this.db.upsertMany(uniqueOrgs, organizations, organizations.jiraId);
    }
    const issueKeys = [...new Set(joinRows.map((r) => r.issueKey))];
    for (const key of issueKeys) {
      await this.db.db.delete(issueOrganizations).where(eq(issueOrganizations.issueKey, key));
    }
    if (joinRows.length > 0) {
      await this.db.db.insert(issueOrganizations).values(joinRows).onConflictDoNothing();
    }
  }

  /**
   * Populate users.organizationId from JSM service-desk organisation membership.
   * For each org we fetch its customer roster once per process and upsert those
   * users with the org link — including customers who have no synced issues, so
   * the full member list is available downstream. Failures are logged, not
   * thrown, so a permissions hiccup never aborts the wider sync.
   */
  private async linkOrganizationMembers(orgIds: number[]): Promise<void> {
    for (const orgId of orgIds) {
      if (this.orgMembersSynced.has(orgId)) continue;
      this.orgMembersSynced.add(orgId);
      try {
        const members = await this.fetchOrganizationMembers(orgId);
        const rows: NewUser[] = members
          .filter((m) => m.accountId)
          .map((m) => ({
            accountId: m.accountId,
            displayName: m.displayName ?? null,
            email: m.emailAddress ?? null,
            organizationId: orgId,
            lastSyncedAt: new Date(),
          }));
        if (rows.length > 0) {
          await this.db.upsertMany(rows, users, users.accountId);
        }
      } catch (err) {
        // Allow a retry on a later sync, and don't fail the whole run.
        this.orgMembersSynced.delete(orgId);
        this.config.logger?.error({ orgId, err }, "Failed to sync organization members");
      }
    }
  }

  private async fetchOrganizationMembers(orgId: number): Promise<JsmCustomer[]> {
    const all: JsmCustomer[] = [];
    const limit = 50;
    let start = 0;
    for (;;) {
      const page = await this.jsmRequest<JsmPagedResponse<JsmCustomer>>(
        `/rest/servicedeskapi/organization/${orgId}/user?start=${start}&limit=${limit}`,
      );
      const values = page.values ?? [];
      all.push(...values);
      if (page.isLastPage || values.length < limit) break;
      start += limit;
    }
    return all;
  }

  /** Raw JSM REST call — servicedeskapi isn't exposed by the Version3Client. */
  private async jsmRequest<T>(path: string): Promise<T> {
    const auth = Buffer.from(`${this.config.jiraEmail}:${this.config.jiraApiToken}`).toString(
      "base64",
    );
    const res = await fetch(`${this.apiBaseUrl}${path}`, {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`JSM request failed: ${path} -> ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as T;
  }

  // ---------------------------------------------------------------------------
  // Issue link helpers
  // ---------------------------------------------------------------------------

  /**
   * Sync issue-link rows from raw issues. Works for both API- and webhook-shaped
   * issues since both carry `fields.issuelinks`.
   *
   * Issues whose `issuelinks` field is absent (e.g. a webhook payload that
   * didn't include it) are skipped so their existing links are not wiped.
   */
  private async upsertIssueLinksFromIssues(
    rawIssues: ReadonlyArray<{ key: string; fields: unknown }>,
  ): Promise<void> {
    const linkRows: NewIssueLink[] = [];
    const processedKeys: string[] = [];
    for (const issue of rawIssues) {
      const fields = issue.fields as Record<string, unknown> | null | undefined;
      const raw = fields?.["issuelinks"];
      if (!Array.isArray(raw)) continue; // field not fetched — leave links untouched
      processedKeys.push(issue.key);
      for (const link of raw) {
        const row = JiraSync.toIssueLinkRow(issue.key, link);
        if (row) linkRows.push(row);
      }
    }
    await this.syncIssueLinkRows(linkRows, processedKeys);
  }

  /**
   * Normalise one Jira `issuelinks` entry into a canonical link row.
   *
   * `outwardIssue` present → the current issue performs the outward verb on it.
   * `inwardIssue` present → the linked issue performs the outward verb on the
   * current issue. Either way `sourceKey` ends up on the outward side.
   */
  private static toIssueLinkRow(issueKey: string, link: unknown): NewIssueLink | null {
    if (typeof link !== "object" || link === null) return null;
    const l = link as {
      id?: string | number;
      type?: { id?: string; name?: string; inward?: string; outward?: string };
      inwardIssue?: { key?: string };
      outwardIssue?: { key?: string };
    };
    if (l.id == null) return null;

    let sourceKey: string;
    let targetKey: string;
    if (l.outwardIssue?.key) {
      sourceKey = issueKey;
      targetKey = l.outwardIssue.key;
    } else if (l.inwardIssue?.key) {
      sourceKey = l.inwardIssue.key;
      targetKey = issueKey;
    } else {
      return null;
    }

    return {
      id: String(l.id),
      typeId: l.type?.id ?? null,
      typeName: l.type?.name ?? null,
      inward: l.type?.inward ?? null,
      outward: l.type?.outward ?? null,
      sourceKey,
      targetKey,
    };
  }

  /**
   * Replace the link rows touching the given issues.
   *
   * Always called with the full set of processed issue keys (even those with
   * an empty `issuelinks` array) so links removed in Jira are cleared. A link
   * appears on both connected issues, so `linkRows` is deduplicated by `id`.
   */
  private async syncIssueLinkRows(linkRows: NewIssueLink[], issueKeys: string[]): Promise<void> {
    for (const key of [...new Set(issueKeys)]) {
      await this.db.db
        .delete(issueLinks)
        .where(or(eq(issueLinks.sourceKey, key), eq(issueLinks.targetKey, key)));
    }
    const deduped = [...new Map(linkRows.map((r) => [r.id, r])).values()];
    if (deduped.length > 0) {
      await this.db.db.insert(issueLinks).values(deduped).onConflictDoNothing();
    }
  }

  private async fetchAndUpsert<TPage>(
    fetchFn: (startAt: number) => Promise<TPage>,
    processFn: (page: TPage) => Promise<number>,
    paginationFn: (page: TPage) => { startAt: number; total: number; count: number },
  ): Promise<SyncResult> {
    let startAt = 0;
    let total = Infinity;
    let synced = 0;
    let errors = 0;
    while (startAt < total) {
      try {
        const page = await fetchFn(startAt);
        const { startAt: nextStart, total: pageTotal, count } = paginationFn(page);
        total = pageTotal;
        const processed = await processFn(page);
        synced += processed;
        startAt = nextStart;
        if (count === 0) break;
      } catch (err) {
        this.config.logger?.error({ startAt, err }, "Fetch/upsert error");
        errors++;
        break;
      }
    }
    return { synced, errors };
  }
}

// ---------------------------------------------------------------------------
// Mapping: Jira REST API models → DB rows (backfill flow)
// ---------------------------------------------------------------------------

function apiIssueToNewIssue(
  issue: Version3Models.Issue,
  mappings?: CustomFieldMapping[],
): NewIssue {
  const f = issue.fields;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allFields = f as Record<string, any>;

  // Apply consumer-configured mappings first
  const { extracted, consumedIds } = mappings?.length
    ? applyCustomFieldMappings(allFields, mappings)
    : { extracted: {}, consumedIds: new Set<string>() };

  // Built-in exclusions that are promoted to dedicated columns
  const builtinExclusions = new Set(["customfield_10014", "customfield_10020"]);

  // Everything else falls into the JSONB bag
  const customFields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(allFields)) {
    if (k.startsWith("customfield_") && !builtinExclusions.has(k) && !consumedIds.has(k)) {
      customFields[k] = v;
    }
  }

  const sprint = (
    allFields["customfield_10020"] as Array<{ id: number; name: string }> | null
  )?.[0];

  return {
    id: issue.id,
    key: issue.key,
    summary: f.summary ?? null,
    status: f.status?.name ?? null,
    issueType: f.issuetype?.name ?? null,
    priority: f.priority?.name ?? null,
    assignee: f.assignee?.accountId ?? null,
    reporter: f.reporter?.accountId ?? null,
    projectKey: allFields["project"]?.key ?? null,
    projectId: allFields["project"]?.id ?? null,
    epicId: f.parent?.id ?? allFields["customfield_10014"] ?? null,
    sprintId: sprint ? String(sprint.id) : null,
    labels: f.labels ?? null,
    components: f.components?.map((c) => ({ id: c.id ?? "", name: c.name ?? "" })) ?? null,
    customFields: Object.keys(customFields).length > 0 ? customFields : null,
    // Always-extracted extended fields
    dueDate: (allFields["duedate"] as string | null) ?? null,
    parentKey: (f.parent as { key?: string } | null)?.key ?? null,
    resolution: (f.resolution as { name?: string } | null)?.name ?? null,
    isDone:
      (f.status as { statusCategory?: { key?: string } } | null)?.statusCategory?.key === "done",
    statusCategoryColor:
      (f.status as { statusCategory?: { colorName?: string } } | null)?.statusCategory?.colorName ??
      null,
    timeEstimate: (allFields["timeoriginalestimate"] as number | null) ?? null,
    timeSpent: (allFields["timespent"] as number | null) ?? null,
    description: allFields["description"] ?? null,
    // Consumer-mapped fields spread on top
    ...extracted,
    deleted: false,
    created: f.created ? new Date(f.created) : null,
    updated: f.updated ? new Date(f.updated) : null,
    lastSyncedAt: null,
  };
}

function apiCommentToNewComment(
  c: Version3Models.Comment,
  issueId: string,
  issueKey?: string,
): NewComment {
  return {
    id: c.id ?? "",
    issueId,
    issueKey: issueKey ?? null,
    author: c.author?.accountId ?? null,
    authorAccountId: c.author?.accountId ?? null,
    authorName: c.author?.displayName ?? null,
    authorAvatar: c.author?.avatarUrls?.["48x48"] ?? null,
    // Body may be an ADF object or a plain string — store as-is for jsonb
    body: c.body ?? null,
    jsdPublic: (c as unknown as { jsdPublic?: boolean }).jsdPublic ?? true,
    deleted: false,
    created: c.created ? new Date(c.created) : null,
    updated: c.updated ? new Date(c.updated) : null,
    lastSyncedAt: null,
  };
}

function apiWorklogToNewWorklog(w: Version3Models.Worklog, issueId: string): NewWorklog {
  return {
    id: w.id ?? "",
    issueId,
    author: w.author?.accountId ?? null,
    comment:
      typeof w.comment === "string" ? w.comment : w.comment ? JSON.stringify(w.comment) : null,
    timeSpentSeconds: w.timeSpentSeconds ?? null,
    started: w.started ? new Date(w.started) : null,
    deleted: false,
    created: w.created ? new Date(w.created) : null,
    updated: w.updated ? new Date(w.updated) : null,
    lastSyncedAt: null,
  };
}

// ---------------------------------------------------------------------------
// Mapping: Webhook payloads → DB rows
// ---------------------------------------------------------------------------

function webhookIssueToNewIssue(
  issue: JiraIssuePayload,
  mappings?: CustomFieldMapping[],
): NewIssue {
  const f = issue.fields;

  // Apply consumer-configured mappings first
  const { extracted, consumedIds } = mappings?.length
    ? applyCustomFieldMappings(f as Record<string, unknown>, mappings)
    : { extracted: {}, consumedIds: new Set<string>() };

  const builtinExclusions = new Set(["customfield_10014", "customfield_10020"]);

  const customFields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (k.startsWith("customfield_") && !builtinExclusions.has(k) && !consumedIds.has(k)) {
      customFields[k] = v;
    }
  }

  const sprint = (f.customfield_10020 ?? [])[0];
  const status = f.status as {
    name?: string;
    statusCategory?: { key?: string; colorName?: string };
  } | null;

  return {
    id: issue.id,
    key: issue.key,
    summary: (f.summary as string | null) ?? null,
    status: status?.name ?? null,
    issueType: f.issuetype?.name ?? null,
    priority: f.priority?.name ?? null,
    assignee: f.assignee?.accountId ?? null,
    reporter: f.reporter?.accountId ?? null,
    projectKey: f.project?.key ?? null,
    projectId: f.project?.id ?? null,
    epicId: f.parent?.id ?? (f.customfield_10014 as string | undefined) ?? null,
    sprintId: sprint ? String(sprint.id) : null,
    labels: (f.labels as string[] | undefined) ?? null,
    components: (f.components as Array<{ id: string; name: string }> | undefined) ?? null,
    customFields: Object.keys(customFields).length > 0 ? customFields : null,
    // Always-extracted extended fields
    dueDate: (f["duedate"] as string | null) ?? null,
    parentKey: f.parent?.key ?? null,
    resolution: (f.resolution as { name?: string } | null)?.name ?? null,
    isDone: status?.statusCategory?.key === "done",
    statusCategoryColor: status?.statusCategory?.colorName ?? null,
    timeEstimate: (f["timeoriginalestimate"] as number | null) ?? null,
    timeSpent: (f["timespent"] as number | null) ?? null,
    description: (f["description"] as object | null) ?? null,
    // Consumer-mapped fields spread on top
    ...extracted,
    deleted: false,
    created: f.created ? new Date(f.created as string) : null,
    updated: f.updated ? new Date(f.updated as string) : null,
    lastSyncedAt: null,
  };
}

function webhookCommentToNewComment(c: JiraCommentPayload): NewComment {
  return {
    id: c.id ?? "",
    issueId: c.issueId ?? "",
    issueKey: (c as unknown as { issueKey?: string }).issueKey ?? null,
    author: c.author?.accountId ?? null,
    authorAccountId: c.author?.accountId ?? null,
    authorName: c.author?.displayName ?? null,
    authorAvatar:
      (c.author as unknown as { avatarUrls?: Record<string, string> })?.avatarUrls?.["48x48"] ??
      null,
    // Body may be an ADF object or a plain string — store as-is for jsonb
    body: c.body ?? null,
    jsdPublic: (c as unknown as { jsdPublic?: boolean }).jsdPublic ?? true,
    deleted: false,
    created: c.created ? new Date(c.created as string) : null,
    updated: c.updated ? new Date(c.updated as string) : null,
    lastSyncedAt: null,
  };
}

function webhookWorklogToNewWorklog(w: JiraWorklogPayload): NewWorklog {
  return {
    id: w.id ?? "",
    issueId: w.issueId ?? "",
    author: w.author?.accountId ?? null,
    comment:
      typeof w.comment === "string" ? w.comment : w.comment ? JSON.stringify(w.comment) : null,
    timeSpentSeconds: w.timeSpentSeconds ?? null,
    started: w.started ? new Date(w.started) : null,
    deleted: false,
    created: w.created ? new Date(w.created) : null,
    updated: w.updated ? new Date(w.updated) : null,
    lastSyncedAt: null,
  };
}

function flattenChangelogHistories(
  histories: Version3Models.Changelog[],
  issueId: string,
  issueKey: string | null,
): NewChangelog[] {
  const rows: NewChangelog[] = [];
  for (const history of histories) {
    if (!history.id) continue;
    const items = history.items ?? [];
    items.forEach((item, idx) => {
      if (!item.field) return;
      rows.push({
        id: `${history.id}-${idx}`,
        issueId,
        issueKey,
        historyId: history.id ?? null,
        authorAccountId: history.author?.accountId ?? null,
        authorName: history.author?.displayName ?? null,
        field: item.field,
        fieldType: item.fieldtype ?? null,
        fromValue: (item.from as string | null) ?? null,
        fromString: item.fromString ?? null,
        toValue: (item.to as string | null) ?? null,
        toString: item.toString ?? null,
        created: history.created ? new Date(history.created) : null,
        lastSyncedAt: null,
      });
    });
  }
  return rows;
}

function webhookChangelogToRows(event: JiraWebhookEvent): NewChangelog[] {
  if (!event.issue || !event.changelog) return [];
  const issueId = event.issue.id;
  const issueKey = event.issue.key ?? null;
  const historyId = event.changelog.id;
  const created = event.timestamp ? new Date(event.timestamp) : null;
  const rows: NewChangelog[] = [];
  event.changelog.items.forEach((item, idx) => {
    if (!item.field) return;
    rows.push({
      id: `${historyId}-${idx}`,
      issueId,
      issueKey,
      historyId,
      authorAccountId: event.user?.accountId ?? null,
      authorName: event.user?.displayName ?? null,
      field: item.field,
      fieldType: item.fieldtype ?? null,
      fromValue: item.from,
      fromString: item.fromString,
      toValue: item.to,
      toString: item.toString,
      created,
      lastSyncedAt: null,
    });
  });
  return rows;
}

function extractUserIds(rawIssues: JiraIssuePayload[]): string[] {
  const ids = new Set<string>();
  for (const issue of rawIssues) {
    if (issue.fields.assignee?.accountId) ids.add(issue.fields.assignee.accountId);
    if (issue.fields.reporter?.accountId) ids.add(issue.fields.reporter.accountId);
  }
  return [...ids];
}

function extractProjectIds(rawIssues: JiraIssuePayload[]): string[] {
  const keys = new Set<string>();
  for (const issue of rawIssues) {
    if (issue.fields.project?.key) keys.add(issue.fields.project.key);
  }
  return [...keys];
}

export type {
  Issue,
  Comment,
  Worklog,
  User,
  Project,
  Sprint,
  Organization,
  IssueOrganization,
  IssueLink,
  Changelog,
};
