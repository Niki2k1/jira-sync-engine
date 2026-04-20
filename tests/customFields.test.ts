import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { eq, inArray } from "drizzle-orm";
import { applyCustomFieldMappings, buildJqlFields } from "../src/fieldExtractors.ts";
import type { CustomFieldMapping } from "../src/types.ts";
import { createTestJiraSync } from "./helpers/setup.ts";
import { createMockJiraClient } from "./helpers/mockJira.ts";
import type { JiraSync } from "../src/jiraSync.ts";
import {
  issueOrganizations,
  issues,
  issueSprints,
  organizations,
  sprints,
} from "../src/schema/index.ts";
import type { Version3Models } from "jira.js/version3";

// ---------------------------------------------------------------------------
// Unit tests: applyCustomFieldMappings
// ---------------------------------------------------------------------------

describe("applyCustomFieldMappings", () => {
  const fields = {
    customfield_10108: "high",
    customfield_10031: { value: "Critical", id: "1" },
    customfield_10213: { accountId: "acc-001", displayName: "Alice" },
    customfield_99999: "untouched",
  };

  test("extracts a direct string value", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10108", column: "impact", extract: "direct" },
    ];
    const { extracted } = applyCustomFieldMappings(fields, mappings);
    expect(extracted.impact).toBe("high");
  });

  test("extracts .value from option objects", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10031", column: "urgency", extract: "value" },
    ];
    const { extracted } = applyCustomFieldMappings(fields, mappings);
    expect(extracted.urgency).toBe("Critical");
  });

  test("extracts .accountId from user objects", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10213", column: "ownerId", extract: "accountId" },
    ];
    const { extracted } = applyCustomFieldMappings(fields, mappings);
    expect(extracted.ownerId).toBe("acc-001");
  });

  test("uses a custom extractor function", () => {
    const mappings: CustomFieldMapping[] = [
      {
        jiraFieldId: "customfield_10031",
        column: "urgencyRaw",
        extract: (raw) => (raw as { id: string }).id,
      },
    ];
    const { extracted } = applyCustomFieldMappings(fields, mappings);
    expect(extracted.urgencyRaw).toBe("1");
  });

  test("returns null for missing fields", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_00000", column: "missing", extract: "direct" },
    ];
    const { extracted } = applyCustomFieldMappings(fields, mappings);
    expect(extracted.missing).toBeNull();
  });

  test("returns null for accountId when field is not a user object", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10108", column: "ownerFromString", extract: "accountId" },
    ];
    const { extracted } = applyCustomFieldMappings(fields, mappings);
    expect(extracted.ownerFromString).toBeNull();
  });

  test("'value' extractor falls back to string coercion for non-objects", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10108", column: "impact", extract: "value" },
    ];
    const { extracted } = applyCustomFieldMappings(fields, mappings);
    expect(extracted.impact).toBe("high");
  });

  test("marks consumed field IDs in returned set", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10108", column: "impact", extract: "direct" },
      { jiraFieldId: "customfield_10031", column: "urgency", extract: "value" },
    ];
    const { consumedIds } = applyCustomFieldMappings(fields, mappings);
    expect(consumedIds.has("customfield_10108")).toBe(true);
    expect(consumedIds.has("customfield_10031")).toBe(true);
    expect(consumedIds.has("customfield_99999")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Unit tests: buildJqlFields
// ---------------------------------------------------------------------------

describe("buildJqlFields", () => {
  test("returns *all when no mappings are configured", () => {
    expect(buildJqlFields(undefined, undefined)).toEqual(["*all"]);
    expect(buildJqlFields([], undefined)).toEqual(["*all"]);
  });

  test("includes base fields and mapped field IDs when mappings are provided", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10108", column: "impact", extract: "direct" },
    ];
    const fields = buildJqlFields(mappings, undefined);
    expect(fields).toContain("summary");
    expect(fields).toContain("status");
    expect(fields).toContain("customfield_10108");
    expect(fields).not.toContain("*all");
  });

  test("includes additional fields from config", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10108", column: "impact", extract: "direct" },
    ];
    const fields = buildJqlFields(mappings, ["customfield_10026"]);
    expect(fields).toContain("customfield_10026");
  });

  test("deduplicates fields", () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "summary", column: "summaryDupe", extract: "direct" },
    ];
    const fields = buildJqlFields(mappings, ["summary"]);
    const summaryCount = fields.filter((f) => f === "summary").length;
    expect(summaryCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Integration tests: sprint + organization sync with the DB
// ---------------------------------------------------------------------------

let jiraSync: JiraSync;
let mockClient: ReturnType<typeof createMockJiraClient>;

const SPRINT_MAPPINGS: CustomFieldMapping[] = [
  { jiraFieldId: "customfield_10020", column: "_sprint", extract: (raw) => raw },
];

const ORG_MAPPINGS: CustomFieldMapping[] = [
  { jiraFieldId: "customfield_10002", column: "_organizations", extract: (raw) => raw },
];

function makeIssueWithSprint(id: string, key: string): Version3Models.Issue {
  return {
    id,
    key,
    self: `https://mycompany.atlassian.net/rest/api/3/issue/${id}`,
    fields: {
      summary: `Issue ${key}`,
      status: {
        name: "To Do",
        id: "1",
        statusCategory: { id: 2, key: "new", colorName: "blue-gray", name: "To Do" },
        self: "",
      },
      issuetype: { id: "1", name: "Task", subtask: false, self: "", iconUrl: "" },
      priority: { id: "3", name: "Medium", self: "" },
      assignee: null,
      reporter: null,
      project: { id: "10000", key: "CF", name: "Custom Fields Test", self: "" },
      created: "2024-03-27T00:00:00.000Z",
      updated: "2024-03-27T00:00:00.000Z",
      labels: [],
      components: [],
      customfield_10020: [
        {
          id: 42,
          name: "Sprint One",
          state: "active",
          boardId: 7,
          startDate: "2026-03-24T00:00:00.000Z",
          endDate: "2026-04-07T00:00:00.000Z",
          goal: "Ship board feature",
        },
      ],
    },
  } as unknown as Version3Models.Issue;
}

function makeIssueWithOrgs(id: string, key: string): Version3Models.Issue {
  return {
    id,
    key,
    self: `https://mycompany.atlassian.net/rest/api/3/issue/${id}`,
    fields: {
      summary: `Issue ${key}`,
      status: {
        name: "Done",
        id: "3",
        statusCategory: { id: 3, key: "done", colorName: "green", name: "Done" },
        self: "",
      },
      issuetype: { id: "1", name: "Task", subtask: false, self: "", iconUrl: "" },
      priority: { id: "3", name: "Medium", self: "" },
      assignee: null,
      reporter: null,
      project: { id: "10000", key: "CF", name: "Custom Fields Test", self: "" },
      created: "2024-03-27T00:00:00.000Z",
      updated: "2024-03-27T00:00:00.000Z",
      labels: [],
      components: [],
      customfield_10002: [
        { id: 100, name: "Acme Corp" },
        { id: 101, name: "Beta Ltd" },
      ],
    },
  } as unknown as Version3Models.Issue;
}

beforeAll(() => {
  jiraSync = createTestJiraSync({
    backfillRelatedEntities: false,
    customFieldMappings: [...SPRINT_MAPPINGS, ...ORG_MAPPINGS],
  });
  mockClient = createMockJiraClient();
  Object.assign(jiraSync, { client: mockClient });
});

afterAll(async () => {
  if (!jiraSync) return;
  await jiraSync.db.db
    .delete(issueOrganizations)
    .where(inArray(issueOrganizations.issueKey, ["CF-1", "CF-2"]));
  await jiraSync.db.db.delete(issueSprints).where(inArray(issueSprints.issueKey, ["CF-1", "CF-2"]));
  await jiraSync.db.db.delete(issues).where(inArray(issues.id, ["cf-001", "cf-002"]));
  await jiraSync.db.db.delete(sprints).where(inArray(sprints.jiraId, [42, 43]));
  await jiraSync.db.db.delete(organizations).where(inArray(organizations.jiraId, [100, 101]));
  await jiraSync.close();
});

describe("sprint upsert during issue sync", () => {
  test("upserts sprint row when sprint data is present in issue", async () => {
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [makeIssueWithSprint("cf-001", "CF-1")],
      nextPageToken: undefined,
    });

    await jiraSync.syncIssues({ jql: "key = CF-1" });

    const sprintRows = await jiraSync.db.db.select().from(sprints).where(eq(sprints.jiraId, 42));
    expect(sprintRows).toHaveLength(1);
    expect(sprintRows[0].name).toBe("Sprint One");
    expect(sprintRows[0].state).toBe("active");
    expect(sprintRows[0].boardId).toBe(7);
    expect(sprintRows[0].startDate).toEqual(new Date("2026-03-24T00:00:00.000Z"));
    expect(sprintRows[0].endDate).toEqual(new Date("2026-04-07T00:00:00.000Z"));
    expect(sprintRows[0].goal).toBe("Ship board feature");
  });

  test("issue.isDone is false when status category is not done", async () => {
    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "cf-001"));
    expect(rows[0].isDone).toBe(false);
  });

  test("issue.parentKey is null when no parent", async () => {
    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "cf-001"));
    expect(rows[0].parentKey).toBeNull();
  });

  test("populates issue_sprints junction for the linked sprint", async () => {
    const joinRows = await jiraSync.db.db
      .select()
      .from(issueSprints)
      .where(eq(issueSprints.issueKey, "CF-1"));
    expect(joinRows).toHaveLength(1);
    expect(joinRows[0].sprintId).toBe(42);
  });

  test("persists ALL sprints when issue is in multiple sprints (carry-over)", async () => {
    // Simulate AFS-4909: ticket carried over from a closed sprint into the next active one.
    const issue = makeIssueWithSprint("cf-001", "CF-1");
    (issue.fields as Record<string, unknown>).customfield_10020 = [
      {
        id: 42,
        name: "Sprint One",
        state: "closed",
        boardId: 7,
        startDate: "2026-03-24T00:00:00.000Z",
        endDate: "2026-04-07T00:00:00.000Z",
        completeDate: "2026-04-07T00:00:00.000Z",
        goal: "Ship board feature",
      },
      {
        id: 43,
        name: "Sprint Two",
        state: "active",
        boardId: 7,
        startDate: "2026-04-07T00:00:00.000Z",
        endDate: "2026-04-21T00:00:00.000Z",
        goal: "Polish",
      },
    ];
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [issue],
      nextPageToken: undefined,
    });

    await jiraSync.syncIssues({ jql: "key = CF-1" });

    const sprintRows = await jiraSync.db.db
      .select()
      .from(sprints)
      .where(inArray(sprints.jiraId, [42, 43]));
    expect(sprintRows.map((s) => s.jiraId).sort()).toEqual([42, 43]);

    const joinRows = await jiraSync.db.db
      .select()
      .from(issueSprints)
      .where(eq(issueSprints.issueKey, "CF-1"));
    expect(joinRows.map((j) => j.sprintId).sort()).toEqual([42, 43]);
  });

  test("re-syncing replaces issue_sprints rows when sprint set changes", async () => {
    // Now the ticket has only the active sprint (closed sprint dropped).
    const issue = makeIssueWithSprint("cf-001", "CF-1");
    (issue.fields as Record<string, unknown>).customfield_10020 = [
      {
        id: 43,
        name: "Sprint Two",
        state: "active",
        boardId: 7,
        startDate: "2026-04-07T00:00:00.000Z",
        endDate: "2026-04-21T00:00:00.000Z",
        goal: "Polish",
      },
    ];
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [issue],
      nextPageToken: undefined,
    });

    await jiraSync.syncIssues({ jql: "key = CF-1" });

    const joinRows = await jiraSync.db.db
      .select()
      .from(issueSprints)
      .where(eq(issueSprints.issueKey, "CF-1"));
    expect(joinRows).toHaveLength(1);
    expect(joinRows[0].sprintId).toBe(43);
  });
});

describe("organization sync during issue sync", () => {
  test("upserts organization rows and populates join table", async () => {
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [makeIssueWithOrgs("cf-002", "CF-2")],
      nextPageToken: undefined,
    });

    await jiraSync.syncIssues({ jql: "key = CF-2" });

    const orgRows = await jiraSync.db.db
      .select()
      .from(organizations)
      .where(inArray(organizations.jiraId, [100, 101]));
    expect(orgRows).toHaveLength(2);
    expect(orgRows.map((r) => r.name).sort()).toEqual(["Acme Corp", "Beta Ltd"]);

    const joinRows = await jiraSync.db.db
      .select()
      .from(issueOrganizations)
      .where(eq(issueOrganizations.issueKey, "CF-2"));
    expect(joinRows).toHaveLength(2);
  });

  test("issue.isDone is true when status category is done", async () => {
    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "cf-002"));
    expect(rows[0].isDone).toBe(true);
    expect(rows[0].statusCategoryColor).toBe("green");
  });

  test("re-syncing the same issue replaces organization join rows", async () => {
    mockClient.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [
        {
          ...makeIssueWithOrgs("cf-002", "CF-2"),
          fields: {
            ...makeIssueWithOrgs("cf-002", "CF-2").fields,
            // only one org now
            customfield_10002: [{ id: 100, name: "Acme Corp" }],
          },
        },
      ],
      nextPageToken: undefined,
    });

    await jiraSync.syncIssues({ jql: "key = CF-2" });

    const joinRows = await jiraSync.db.db
      .select()
      .from(issueOrganizations)
      .where(eq(issueOrganizations.issueKey, "CF-2"));
    expect(joinRows).toHaveLength(1);
    expect(joinRows[0].organizationId).toBe(100);
  });
});

describe("custom field mappings applied to issue columns", () => {
  test("mapped fields are populated in dedicated columns", async () => {
    const mappings: CustomFieldMapping[] = [
      { jiraFieldId: "customfield_10108", column: "impact", extract: "direct" },
      { jiraFieldId: "customfield_10031", column: "urgency", extract: "value" },
    ];
    const sync = createTestJiraSync({
      backfillRelatedEntities: false,
      customFieldMappings: mappings,
    });
    const client = createMockJiraClient();
    Object.assign(sync, { client });

    const issue: Version3Models.Issue = {
      id: "cf-mapped-001",
      key: "CF-M1",
      self: "",
      fields: {
        summary: "Mapped issue",
        status: {
          name: "To Do",
          id: "1",
          statusCategory: { id: 2, key: "new", colorName: "blue-gray", name: "To Do" },
          self: "",
        },
        issuetype: { id: "1", name: "Task", subtask: false, self: "", iconUrl: "" },
        priority: { id: "3", name: "Medium", self: "" },
        assignee: null,
        reporter: null,
        project: { id: "10000", key: "CF", name: "Custom Fields Test", self: "" },
        created: "2024-03-27T00:00:00.000Z",
        updated: "2024-03-27T00:00:00.000Z",
        labels: [],
        components: [],
        customfield_10108: "high",
        customfield_10031: { value: "Urgent", id: "2" },
      },
    } as unknown as Version3Models.Issue;

    client.issueSearch.searchForIssuesUsingJqlEnhancedSearchPost.mockResolvedValueOnce({
      issues: [issue],
      nextPageToken: undefined,
    });

    await sync.syncIssues({ jql: "key = CF-M1" });

    const rows = await sync.db.db.select().from(issues).where(eq(issues.id, "cf-mapped-001"));
    expect(rows[0].impact).toBe("high");
    expect(rows[0].urgency).toBe("Urgent");
    // Mapped fields should not appear in the JSONB bag
    expect(
      (rows[0].customFields as Record<string, unknown> | null)?.["customfield_10108"],
    ).toBeUndefined();
    expect(
      (rows[0].customFields as Record<string, unknown> | null)?.["customfield_10031"],
    ).toBeUndefined();

    // Cleanup
    await sync.db.db.delete(issues).where(eq(issues.id, "cf-mapped-001"));
    await sync.close();
  });
});
