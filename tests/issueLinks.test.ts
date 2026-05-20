import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { inArray } from "drizzle-orm";
import { createTestJiraSync } from "./helpers/setup.ts";
import { createMockJiraClient } from "./helpers/mockJira.ts";
import type { JiraSync } from "../src/jiraSync.ts";
import { issueLinks, issues } from "../src/schema/index.ts";
import type { Version3Models } from "jira.js/version3";

let jiraSync: JiraSync;
let mockClient: ReturnType<typeof createMockJiraClient>;

const ISSUE_IDS = ["il-001", "il-002"];

const blocksType = { id: "10000", name: "Blocks", inward: "is blocked by", outward: "blocks" };

function makeJiraIssue(id: string, key: string, issuelinks: unknown[] = []): Version3Models.Issue {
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
      project: { id: "10000", key: "IL", name: "Issue Links Test", self: "" },
      created: "2024-03-27T00:00:00.000Z",
      updated: "2024-03-27T00:00:00.000Z",
      labels: [],
      components: [],
      issuelinks,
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
  await jiraSync.db.db.delete(issueLinks).where(inArray(issueLinks.id, ["link-1"]));
  await jiraSync.db.db.delete(issues).where(inArray(issues.id, ISSUE_IDS));
  await jiraSync.close();
});

describe("syncIssues — issue links", () => {
  test("stores an outward link canonically (source = outward side)", async () => {
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [
        makeJiraIssue("il-001", "IL-1", [
          { id: "link-1", type: blocksType, outwardIssue: { id: "il-002", key: "IL-2" } },
        ]),
        // The same link is also visible from the other side as an inwardIssue.
        makeJiraIssue("il-002", "IL-2", [
          { id: "link-1", type: blocksType, inwardIssue: { id: "il-001", key: "IL-1" } },
        ]),
      ],
      nextPageToken: undefined,
    });

    await jiraSync.syncIssues();

    const rows = await jiraSync.db.db
      .select()
      .from(issueLinks)
      .where(inArray(issueLinks.id, ["link-1"]));

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "link-1",
      typeName: "Blocks",
      inward: "is blocked by",
      outward: "blocks",
      sourceKey: "IL-1",
      targetKey: "IL-2",
    });
  });

  test("clears links dropped from an issue's issuelinks array", async () => {
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [makeJiraIssue("il-001", "IL-1", []), makeJiraIssue("il-002", "IL-2", [])],
      nextPageToken: undefined,
    });

    await jiraSync.syncIssues();

    const rows = await jiraSync.db.db
      .select()
      .from(issueLinks)
      .where(inArray(issueLinks.id, ["link-1"]));
    expect(rows).toHaveLength(0);
  });
});
