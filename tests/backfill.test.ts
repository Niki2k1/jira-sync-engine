import { afterAll, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { eq, inArray } from "drizzle-orm";
import { createTestJiraSync } from "./helpers/setup.ts";
import { createMockJiraClient } from "./helpers/mockJira.ts";
import type { JiraSync } from "../src/jiraSync.ts";
import { comments, issues, worklogs } from "../src/schema/index.ts";
import type { Version3Models } from "jira.js/version3";

let jiraSync: JiraSync;
let mockClient: ReturnType<typeof createMockJiraClient>;

function makeJiraIssue(id: string, key: string): Version3Models.Issue {
  return {
    id,
    key,
    self: `https://mycompany.atlassian.net/rest/api/3/issue/${id}`,
    fields: {
      summary: `Issue ${key}`,
      status: {
        name: "To Do",
        id: "1",
        statusCategory: { id: 1, key: "new", colorName: "blue-gray", name: "To Do" },
        self: "",
      },
      issuetype: { id: "1", name: "Task", subtask: false, self: "", iconUrl: "" },
      priority: { id: "3", name: "Medium", self: "" },
      assignee: null,
      reporter: null,
      project: { id: "10000", key: "BF", name: "Backfill Test", self: "" },
      created: "2024-03-27T00:00:00.000Z",
      updated: "2024-03-27T00:00:00.000Z",
      labels: [],
      components: [],
    },
  } as unknown as Version3Models.Issue;
}

beforeAll(() => {
  jiraSync = createTestJiraSync({ backfillRelatedEntities: false });
  mockClient = createMockJiraClient();
  Object.assign(jiraSync, { client: mockClient });
});

afterAll(async () => {
  if (!jiraSync) return;
  await jiraSync.db.db.delete(issues).where(inArray(issues.id, ["bf-001", "bf-002", "bf-003"]));
  await jiraSync.db.db.delete(comments).where(eq(comments.issueId, "bf-001"));
  await jiraSync.db.db.delete(worklogs).where(eq(worklogs.issueId, "bf-001"));
  await jiraSync.close();
});

describe("syncIssues — pagination", () => {
  test("fetches multiple pages and inserts all issues", async () => {
    // Page 1: 2 issues, with nextPageToken to trigger second fetch
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost
      .mockResolvedValueOnce({
        issues: [makeJiraIssue("bf-001", "BF-1"), makeJiraIssue("bf-002", "BF-2")],
        nextPageToken: "page2token",
      })
      // Page 2: 1 issue, no nextPageToken → done
      .mockResolvedValueOnce({
        issues: [makeJiraIssue("bf-003", "BF-3")],
        nextPageToken: undefined,
      });

    const result = await jiraSync.syncIssues({ jql: "project = BF" });

    expect(result.synced).toBe(3);
    expect(result.errors).toBe(0);

    const rows = await jiraSync.db.db
      .select()
      .from(issues)
      .where(inArray(issues.id, ["bf-001", "bf-002", "bf-003"]));
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.key).sort()).toEqual(["BF-1", "BF-2", "BF-3"]);
  });

  test("returns synced=0 when no issues match JQL", async () => {
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [],
      nextPageToken: undefined,
    });

    const result = await jiraSync.syncIssues({ jql: "project = EMPTY" });
    expect(result.synced).toBe(0);
    expect(result.errors).toBe(0);
  });
});

describe("syncComments", () => {
  test("fetches comments for given issue IDs", async () => {
    const mockComment = {
      id: "cmt-backfill-001",
      self: "",
      author: { accountId: "user-001", displayName: "Alice" },
      body: "Backfill comment",
      created: "2024-03-27T00:00:00.000Z",
      updated: "2024-03-27T00:00:00.000Z",
    } as unknown as Version3Models.Comment;

    mockClient.issueComments.getComments.mockResolvedValueOnce({
      startAt: 0,
      maxResults: 100,
      total: 1,
      comments: [mockComment],
    });

    const result = await jiraSync.syncComments(["bf-001"]);
    expect(result.synced).toBe(1);
    expect(result.errors).toBe(0);

    const rows = await jiraSync.db.db
      .select()
      .from(comments)
      .where(eq(comments.id, "cmt-backfill-001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].issueId).toBe("bf-001");
    expect(rows[0].body).toBe("Backfill comment");

    // Cleanup
    await jiraSync.db.db.delete(comments).where(eq(comments.id, "cmt-backfill-001"));
  });

  test("soft-deletes stored comments that are missing from the Jira response", async () => {
    const past = new Date("2024-01-01T00:00:00.000Z");
    // Two comments a prior sync had stored for this issue.
    await jiraSync.db.db.insert(comments).values([
      { id: "cmt-recon-keep", issueId: "bf-recon", body: "Still in Jira", lastSyncedAt: past },
      { id: "cmt-recon-gone", issueId: "bf-recon", body: "Deleted in Jira", lastSyncedAt: past },
    ]);

    // Jira's REST API now returns only the surviving comment; the other was
    // deleted and simply no longer appears in the response.
    mockClient.issueComments.getComments.mockResolvedValueOnce({
      startAt: 0,
      maxResults: 100,
      total: 1,
      comments: [
        {
          id: "cmt-recon-keep",
          self: "",
          author: { accountId: "user-001", displayName: "Alice" },
          body: "Still in Jira",
          created: "2024-03-27T00:00:00.000Z",
          updated: "2024-03-27T00:00:00.000Z",
        } as unknown as Version3Models.Comment,
      ],
    });

    const result = await jiraSync.syncComments(["bf-recon"]);
    expect(result.errors).toBe(0);

    const rows = await jiraSync.db.db
      .select()
      .from(comments)
      .where(eq(comments.issueId, "bf-recon"));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId["cmt-recon-keep"].deleted).toBe(false);
    expect(byId["cmt-recon-gone"].deleted).toBe(true);

    // Cleanup
    await jiraSync.db.db.delete(comments).where(eq(comments.issueId, "bf-recon"));
  });

  test("does not reconcile deletions when the comment fetch fails", async () => {
    const past = new Date("2024-01-01T00:00:00.000Z");
    await jiraSync.db.db.insert(comments).values({
      id: "cmt-recon-err",
      issueId: "bf-recon-err",
      body: "Survives a failed fetch",
      lastSyncedAt: past,
    });

    // A partial/failed fetch yields an incomplete live set — reconciling off it
    // would wrongly delete live comments, so it must be skipped.
    mockClient.issueComments.getComments.mockRejectedValueOnce(new Error("boom"));

    const result = await jiraSync.syncComments(["bf-recon-err"]);
    expect(result.errors).toBe(1);

    const rows = await jiraSync.db.db
      .select()
      .from(comments)
      .where(eq(comments.id, "cmt-recon-err"));
    expect(rows[0].deleted).toBe(false);

    // Cleanup
    await jiraSync.db.db.delete(comments).where(eq(comments.issueId, "bf-recon-err"));
  });
});

describe("syncWorklogs", () => {
  test("fetches worklogs for given issue IDs", async () => {
    const mockWorklog = {
      id: "wl-backfill-001",
      self: "",
      author: { accountId: "user-001", displayName: "Alice" },
      comment: "Backfill worklog",
      started: "2024-03-27T09:00:00.000Z",
      timeSpentSeconds: 1800,
      created: "2024-03-27T00:00:00.000Z",
      updated: "2024-03-27T00:00:00.000Z",
      timeSpent: "30m",
    } as unknown as Version3Models.Worklog;

    mockClient.issueWorklogs.getIssueWorklog.mockResolvedValueOnce({
      startAt: 0,
      maxResults: 100,
      total: 1,
      worklogs: [mockWorklog],
    });

    const result = await jiraSync.syncWorklogs(["bf-001"]);
    expect(result.synced).toBe(1);
    expect(result.errors).toBe(0);

    const rows = await jiraSync.db.db
      .select()
      .from(worklogs)
      .where(eq(worklogs.id, "wl-backfill-001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].issueId).toBe("bf-001");
    expect(rows[0].timeSpentSeconds).toBe(1800);

    // Cleanup
    await jiraSync.db.db.delete(worklogs).where(eq(worklogs.id, "wl-backfill-001"));
  });
});

describe("syncBackfill", () => {
  test("returns combined results for issues, comments, and worklogs", async () => {
    // Reset mocks for a clean run
    vi.clearAllMocks();
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValue({
      issues: [],
      nextPageToken: undefined,
    });
    mockClient.issueComments.getComments.mockResolvedValue({
      startAt: 0,
      maxResults: 100,
      total: 0,
      comments: [],
    });
    mockClient.issueWorklogs.getIssueWorklog.mockResolvedValue({
      startAt: 0,
      maxResults: 100,
      total: 0,
      worklogs: [],
    });

    const sync = await jiraSync.syncBackfill({ jql: "project = NONE" });
    expect(sync.issues).toBeDefined();
    expect(sync.comments).toBeDefined();
    expect(sync.worklogs).toBeDefined();
  });
});
