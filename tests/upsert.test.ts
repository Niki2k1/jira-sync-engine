import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { eq } from "drizzle-orm";
import { createTestJiraSync } from "./helpers/setup.ts";
import { createMockJiraClient } from "./helpers/mockJira.ts";
import type { JiraSync } from "../src/jiraSync.ts";
import { issues } from "../src/schema/index.ts";
import type { JiraIssuePayload } from "../src/types.ts";

let jiraSync: JiraSync;

const baseIssue: JiraIssuePayload = {
  id: "ts-test-001",
  key: "TS-1",
  self: "https://mycompany.atlassian.net/rest/api/3/issue/ts-test-001",
  fields: {
    summary: "Timestamp test issue",
    status: { name: "To Do" },
    issuetype: { name: "Task" },
    priority: { name: "Medium" },
    assignee: null,
    reporter: {
      accountId: "user-001",
      displayName: "Alice Smith",
    },
    project: {
      id: "10000",
      key: "TS",
      name: "Timestamp Tests",
      projectTypeKey: "software",
    },
    labels: [],
    components: [],
  },
};

beforeAll(() => {
  jiraSync = createTestJiraSync({ backfillRelatedEntities: false });
  Object.assign(jiraSync, { client: createMockJiraClient() });
});

afterAll(async () => {
  if (!jiraSync) return;
  await jiraSync.db.db.delete(issues).where(eq(issues.id, "ts-test-001"));
  await jiraSync.close();
});

describe("timestamp-protected upsert", () => {
  test("newer event overwrites older data", async () => {
    const older = { ...baseIssue, fields: { ...baseIssue.fields, summary: "Old summary" } };
    const newer = { ...baseIssue, fields: { ...baseIssue.fields, summary: "New summary" } };

    const olderTs = new Date("2024-03-27T10:00:00Z");
    const newerTs = new Date("2024-03-27T11:00:00Z");

    // Insert older first
    await jiraSync.upsertIssues([older], false, olderTs);
    // Then insert newer
    await jiraSync.upsertIssues([newer], false, newerTs);

    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "ts-test-001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].summary).toBe("New summary");
    expect(rows[0].lastSyncedAt?.toISOString()).toBe(newerTs.toISOString());
  });

  test("older event does NOT overwrite newer data", async () => {
    // Current state: "New summary" at newerTs
    const stale = {
      ...baseIssue,
      fields: { ...baseIssue.fields, summary: "Stale summary" },
    };
    const staleTs = new Date("2024-03-27T09:00:00Z"); // earlier than newerTs

    await jiraSync.upsertIssues([stale], false, staleTs);

    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "ts-test-001"));
    expect(rows).toHaveLength(1);
    // Should still be the newer value
    expect(rows[0].summary).toBe("New summary");
    expect(rows[0].lastSyncedAt?.toISOString()).toBe(
      new Date("2024-03-27T11:00:00Z").toISOString(),
    );
  });

  test("upsertIssues populates labels and components", async () => {
    const withFields: JiraIssuePayload = {
      ...baseIssue,
      fields: {
        ...baseIssue.fields,
        summary: "Fields test",
        labels: ["backend", "auth"],
        components: [{ id: "c1", name: "Auth" }],
      },
    };
    const ts = new Date("2024-03-28T00:00:00Z");
    await jiraSync.upsertIssues([withFields], false, ts);

    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "ts-test-001"));
    expect(rows[0].labels).toEqual(["backend", "auth"]);
    expect(rows[0].components).toEqual([{ id: "c1", name: "Auth" }]);
  });
});
