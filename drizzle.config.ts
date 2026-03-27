import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./server/db/schema.ts",
  out: "./server/db/migrations/postgresql",
  dbCredentials: {
    url: "postgresql://postgres:frozencloud-base-local@localhost:5433/jira-sync-engine",
  },
});
