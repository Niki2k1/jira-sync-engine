import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  dbCredentials: {
    url: "postgresql://postgres:frozencloud-base-local@localhost:5433/jira-sync-engine",
  },
});
