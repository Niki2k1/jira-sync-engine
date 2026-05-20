import type { BuiltinExtractor, CustomFieldMapping } from "./types.ts";

/**
 * Applies configured custom field mappings to a flat Jira fields object.
 *
 * Returns a record whose keys are the target `column` names and whose values
 * are the extracted scalars. Fields not covered by any mapping are excluded
 * from the result — they should be routed to the `custom_fields` JSONB bag by
 * the caller.
 *
 * Also returns the set of `jiraFieldId` values that were consumed so the
 * caller can exclude them from the fallback bag.
 */
export function applyCustomFieldMappings(
  fields: Record<string, unknown>,
  mappings: CustomFieldMapping[],
): { extracted: Record<string, unknown>; consumedIds: Set<string> } {
  const extracted: Record<string, unknown> = {};
  const consumedIds = new Set<string>();

  for (const mapping of mappings) {
    const raw = fields[mapping.jiraFieldId];
    consumedIds.add(mapping.jiraFieldId);
    extracted[mapping.column] = applyExtractor(raw, mapping.extract);
  }

  return { extracted, consumedIds };
}

/**
 * Builds the set of Jira field IDs to request in JQL searches.
 *
 * When mappings are configured the engine requests only the fields it needs
 * instead of `*all`. The caller can also pass extra field names via
 * `additionalFields`.
 */
export function buildJqlFields(
  mappings: CustomFieldMapping[] | undefined,
  additionalFields: string[] | undefined,
): string[] {
  const base = [
    "summary",
    "description",
    "status",
    "issuetype",
    "priority",
    "assignee",
    "reporter",
    "project",
    "parent",
    "labels",
    "components",
    "created",
    "updated",
    "timespent",
    "timeoriginalestimate",
    "attachment",
    "resolution",
    "duedate",
    "issuelinks",
  ];

  if (!mappings || mappings.length === 0) {
    // Fall back to *all when no mappings are configured so nothing is missed
    return ["*all"];
  }

  const fieldSet = new Set<string>(base);
  for (const m of mappings) fieldSet.add(m.jiraFieldId);
  for (const f of additionalFields ?? []) fieldSet.add(f);

  return [...fieldSet];
}

function applyExtractor(
  raw: unknown,
  strategy: BuiltinExtractor | ((raw: unknown) => unknown),
): unknown {
  if (raw == null) return null;
  if (typeof strategy === "function") return strategy(raw);
  switch (strategy) {
    case "direct":
      return raw;
    case "value":
      if (typeof raw === "object" && raw !== null && "value" in raw) {
        return (raw as { value: string }).value;
      }
      return typeof raw === "string" ? raw : String(raw);
    case "accountId":
      if (typeof raw === "object" && raw !== null && "accountId" in raw) {
        return (raw as { accountId: string }).accountId;
      }
      return null;
  }
}
