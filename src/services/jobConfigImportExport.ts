import { isAccountTemplateVariableName } from "@/services/accountTemplateVariablesEnv";
import type { AccountTemplateVariables, AccountVariableImport, JobConfigTemplate, TemplateVariableDefinition } from "@/types/domain";
import { defaultBooleanOutputStyle, describeBooleanVariable } from "@/services/booleanVariable";
import { defaultFormatForVariableType } from "@/services/dateFormat";
import { parseEnumDisplayFormat } from "@/services/enumVariable";

export type JobConfigTemplateExport = Pick<
  JobConfigTemplate,
  "name" | "description" | "payloadTemplate" | "customVariables" | "defaultResourceTemplateId"
> & { accountVariables?: AccountTemplateVariables };

export function serializeJobConfigTemplate(template: JobConfigTemplateExport) {
  const { name, description, payloadTemplate, customVariables, defaultResourceTemplateId, accountVariables } = template;
  return JSON.stringify(
    {
      name,
      description,
      payloadTemplate,
      customVariables: customVariables ?? [],
      defaultResourceTemplateId,
      accountVariables: accountVariables && Object.keys(accountVariables).length ? accountVariables : undefined
    },
    null,
    2
  );
}

export function parseImportedJobConfigTemplate(raw: string, includeVariables = true): JobConfigTemplateExport {
  const parsed = JSON.parse(raw) as Partial<JobConfigTemplateExport>;
  if (!parsed.name?.trim()) {
    throw new Error("Template name is required.");
  }
  if (!parsed.payloadTemplate?.trim()) {
    throw new Error("Payload JSON is required.");
  }
  JSON.parse(parsed.payloadTemplate);

  return {
    accountVariables: includeVariables ? parseAccountVariables(parsed.accountVariables) : undefined,
    name: parsed.name.trim(),
    description: parsed.description?.trim() || undefined,
    payloadTemplate: parsed.payloadTemplate,
    customVariables: (parsed.customVariables ?? []).map(normalizeVariableDefinition),
    defaultResourceTemplateId: parsed.defaultResourceTemplateId || undefined
  };
}

function normalizeVariableDefinition(variable: TemplateVariableDefinition): TemplateVariableDefinition {
  const options = variable.options?.map((option) => option.trim()).filter(Boolean);
  const format =
    variable.type === "boolean"
      ? variable.format?.trim() || defaultBooleanOutputStyle()
      : variable.type === "enum"
        ? parseEnumDisplayFormat(variable.format, options ?? [])
        : variable.format?.trim() ||
          (variable.type === "date" || variable.type === "dateTime" ? defaultFormatForVariableType(variable.type) : undefined);

  return {
    name: variable.name.trim(),
    description:
      variable.type === "boolean" && !variable.description?.trim()
        ? describeBooleanVariable(format, variable.defaultValue as boolean | undefined)
        : variable.description?.trim() || undefined,
    type: variable.type,
    required: variable.required ?? true,
    defaultValue: variable.defaultValue,
    options,
    format
  };
}

export function buildImportedJobConfigTemplate(payload: JobConfigTemplateExport): JobConfigTemplate {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: payload.name,
    description: payload.description,
    payloadTemplate: payload.payloadTemplate,
    customVariables: payload.customVariables,
    defaultResourceTemplateId: payload.defaultResourceTemplateId,
    builtIn: false,
    createdAt: now,
    updatedAt: now
  };
}

function parseAccountVariables(raw: unknown): AccountTemplateVariables | undefined {
  if (raw === undefined) return;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid account variables.");
  const variables: AccountTemplateVariables = Object.create(null);
  for (const [name, entry] of Object.entries(raw)) {
    if (!isAccountTemplateVariableName(name)) throw new Error("Invalid or reserved account variable name.");
    if (typeof entry === "string") {
      variables[name] = { value: entry };
    } else if (
      entry &&
      typeof entry === "object" &&
      typeof entry.value === "string" &&
      (entry.description === undefined || typeof entry.description === "string")
    ) {
      variables[name] = { value: entry.value, description: entry.description };
    } else {
      throw new Error("Invalid account variable value.");
    }
  }
  return variables;
}

export function planVariableImport(local: AccountTemplateVariables, incoming: AccountTemplateVariables): AccountVariableImport {
  const variables: AccountTemplateVariables = Object.create(null);
  const expected: AccountTemplateVariables = Object.create(null);
  for (const [name, next] of Object.entries(incoming)) {
    const current = Object.hasOwn(local, name) ? local[name] : undefined;
    if (current) {
      if (current.value === next.value && (current.description ?? "") === (next.description ?? "")) continue;
      expected[name] = current;
    }
    variables[name] = next;
  }
  return { variables, expected };
}
