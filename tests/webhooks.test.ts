import { createHmac } from "node:crypto";
import issueCreated from "./fixtures/issue_created.json" with { type: "json" };
import issueUpdated from "./fixtures/issue_updated.json" with { type: "json" };
import issueDeleted from "./fixtures/issue_deleted.json" with { type: "json" };
import commentCreated from "./fixtures/comment_created.json" with { type: "json" };
import commentUpdated from "./fixtures/comment_updated.json" with { type: "json" };
import commentDeleted from "./fixtures/comment_deleted.json" with { type: "json" };
import worklogCreated from "./fixtures/worklog_created.json" with { type: "json" };
import worklogUpdated from "./fixtures/worklog_updated.json" with { type: "json" };
import worklogDeleted from "./fixtures/worklog_deleted.json" with { type: "json" };
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { eq } from "drizzle-orm";
import { createTestJiraSync, TEST_WEBHOOK_SECRET } from "./helpers/setup.ts";
import { createMockJiraClient } from "./helpers/mockJira.ts";
import type { JiraSync } from "../src/jiraSync.ts";
import type { JiraWebhookEvent } from "../src/types.ts";
import { comments, issues, worklogs } from "../src/schema/index.ts";

let jiraSync: JiraSync;

beforeAll(() => {
  jiraSync = createTestJiraSync();
  Object.assign(jiraSync, { client: createMockJiraClient() });
});

afterAll(async () => {
  if (!jiraSync) return;
  await jiraSync.db.db.delete(issues).where(eq(issues.key, "PROJ-1"));
  await jiraSync.db.db.delete(issues).where(eq(issues.key, "PROJ-2"));
  await jiraSync.db.db.delete(issues).where(eq(issues.key, "PROJ-SIG"));
  await jiraSync.db.db.delete(comments).where(eq(comments.id, "30001"));
  await jiraSync.db.db.delete(comments).where(eq(comments.id, "30002"));
  await jiraSync.db.db.delete(worklogs).where(eq(worklogs.id, "40001"));
  await jiraSync.db.db.delete(worklogs).where(eq(worklogs.id, "40002"));
  await jiraSync.close();
});

function signPayload(payload: object): string {
  return createHmac("sha256", TEST_WEBHOOK_SECRET)
    .update(Buffer.from(JSON.stringify(payload)))
    .digest("hex");
}

const fixtures = {
  issue_created: issueCreated,
  issue_updated: issueUpdated,
  issue_deleted: issueDeleted,
  comment_created: commentCreated,
  comment_updated: commentUpdated,
  comment_deleted: commentDeleted,
  worklog_created: worklogCreated,
  worklog_updated: worklogUpdated,
  worklog_deleted: worklogDeleted,
} as const;

type FixtureName = keyof typeof fixtures;

function loadFixture(name: FixtureName): JiraWebhookEvent {
  return structuredClone(fixtures[name]) as unknown as JiraWebhookEvent;
}

describe("webhook signature verification", () => {
  test("rejects invalid signature", async () => {
    const fixture = loadFixture("issue_created");
    const payload = Buffer.from(JSON.stringify(fixture));
    await expect(jiraSync.processWebhook(payload, "bad-signature")).rejects.toThrow(
      "Webhook signature verification failed",
    );
  });

  test("accepts valid signature", async () => {
    const fixture = loadFixture("issue_created");
    fixture.issue!.id = "webhook-sig-test";
    fixture.issue!.key = "PROJ-SIG";
    const payload = Buffer.from(JSON.stringify(fixture));
    const sig = signPayload(fixture);
    await expect(jiraSync.processWebhook(payload, sig)).resolves.not.toThrow();
  });
});

describe("issue events", () => {
  test("jira:issue_created inserts a row", async () => {
    const fixture = loadFixture("issue_created");
    await jiraSync.processEvent(fixture);

    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "10001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("PROJ-1");
    expect(rows[0].status).toBe("To Do");
    expect(rows[0].deleted).toBe(false);
  });

  test("jira:issue_updated overwrites existing row", async () => {
    const fixture = loadFixture("issue_updated");
    await jiraSync.processEvent(fixture);

    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "10001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("In Progress");
    expect(rows[0].summary).toBe("Fix login bug (updated)");
  });

  test("jira:issue_deleted soft-deletes the row", async () => {
    const createFixture = loadFixture("issue_created");
    createFixture.issue!.id = "10002";
    createFixture.issue!.key = "PROJ-2";
    createFixture.issue!.fields.summary = "Old issue to delete";
    await jiraSync.processEvent(createFixture);

    const deleteFixture = loadFixture("issue_deleted");
    await jiraSync.processEvent(deleteFixture);

    const rows = await jiraSync.db.db.select().from(issues).where(eq(issues.id, "10002"));
    expect(rows).toHaveLength(1);
    expect(rows[0].deleted).toBe(true);
  });
});

describe("comment events", () => {
  test("comment_created inserts a row", async () => {
    const fixture = loadFixture("comment_created");
    await jiraSync.processEvent(fixture);

    const rows = await jiraSync.db.db.select().from(comments).where(eq(comments.id, "30001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].issueId).toBe("10001");
    expect(rows[0].body).toBe("This is a test comment.");
  });

  test("comment_updated overwrites existing row", async () => {
    const fixture = loadFixture("comment_updated");
    await jiraSync.processEvent(fixture);

    const rows = await jiraSync.db.db.select().from(comments).where(eq(comments.id, "30001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toBe("This is an updated test comment.");
  });

  test("comment_deleted soft-deletes the row", async () => {
    const createFixture = loadFixture("comment_created");
    createFixture.comment!.id = "30002";
    createFixture.comment!.body = "Comment to delete.";
    await jiraSync.processEvent(createFixture);

    const deleteFixture = loadFixture("comment_deleted");
    await jiraSync.processEvent(deleteFixture);

    const rows = await jiraSync.db.db.select().from(comments).where(eq(comments.id, "30002"));
    expect(rows).toHaveLength(1);
    expect(rows[0].deleted).toBe(true);
  });
});

describe("worklog events", () => {
  test("worklog_created inserts a row", async () => {
    const fixture = loadFixture("worklog_created");
    await jiraSync.processEvent(fixture);

    const rows = await jiraSync.db.db.select().from(worklogs).where(eq(worklogs.id, "40001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].issueId).toBe("10001");
    expect(rows[0].timeSpentSeconds).toBe(3600);
  });

  test("worklog_updated overwrites existing row", async () => {
    const fixture = loadFixture("worklog_updated");
    await jiraSync.processEvent(fixture);

    const rows = await jiraSync.db.db.select().from(worklogs).where(eq(worklogs.id, "40001"));
    expect(rows).toHaveLength(1);
    expect(rows[0].timeSpentSeconds).toBe(7200);
  });

  test("worklog_deleted soft-deletes the row", async () => {
    const createFixture = loadFixture("worklog_created");
    createFixture.worklog!.id = "40002";
    createFixture.worklog!.timeSpentSeconds = 1800;
    await jiraSync.processEvent(createFixture);

    const deleteFixture = loadFixture("worklog_deleted");
    await jiraSync.processEvent(deleteFixture);

    const rows = await jiraSync.db.db.select().from(worklogs).where(eq(worklogs.id, "40002"));
    expect(rows).toHaveLength(1);
    expect(rows[0].deleted).toBe(true);
  });
});
