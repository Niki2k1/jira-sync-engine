import { vi } from "vite-plus/test";
import type { Version3Models } from "jira.js/version3";

export const mockUser: Version3Models.User = {
  accountId: "user-001",
  displayName: "Alice Smith",
  emailAddress: "alice@example.com",
  active: true,
  accountType: "atlassian",
  self: "https://mycompany.atlassian.net/rest/api/3/user?accountId=user-001",
  avatarUrls: {} as Version3Models.User["avatarUrls"],
};

export const mockProject = {
  id: "10000",
  key: "PROJ",
  name: "My Project",
  projectTypeKey: "software",
  self: "https://mycompany.atlassian.net/rest/api/3/project/10000",
} as unknown as Version3Models.Project;

export const mockSearchResults: Version3Models.SearchAndReconcileResults = {
  issues: [],
};

export const mockPageOfComments: Version3Models.PageOfComments = {
  startAt: 0,
  maxResults: 100,
  total: 0,
  comments: [],
};

export const mockPageOfWorklogs: Version3Models.PageOfWorklogs = {
  startAt: 0,
  maxResults: 100,
  total: 0,
  worklogs: [],
};

export function createMockJiraClient() {
  return {
    issueSearch: {
      searchForIssuesUsingJqlEnhancedSearchPost: vi.fn().mockResolvedValue(mockSearchResults),
    },
    issueComments: {
      getComments: vi.fn().mockResolvedValue(mockPageOfComments),
    },
    issueWorklogs: {
      getIssueWorklog: vi.fn().mockResolvedValue(mockPageOfWorklogs),
    },
    projects: {
      getProject: vi.fn().mockResolvedValue(mockProject),
    },
    users: {
      getUser: vi.fn().mockResolvedValue(mockUser),
    },
  };
}
