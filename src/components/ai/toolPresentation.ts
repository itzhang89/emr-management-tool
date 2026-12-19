import { workspaceTools } from "@/hooks/useWorkspaces";

export const toolCategoryLabels = {
  emr: "EMR",
  logs: "Logs",
  glue: "Glue / Athena",
  dbhub: "DBHub",
  runbook: "Runbooks",
  workspace: "Workspaces"
};

export const toolLabels: Record<string, string> = {
  ...workspaceTools,
  analyze_job_failure: "Analyze job failure",
  find_job: "Find job",
  list_accounts: "Accounts",
  list_job_log_objects: "List log files",
  get_job_log_text: "Read log",
  match_runbooks: "Match rules",
  propose_rerun_job: "Rerun",
  execute_athena_sql: "Run SQL",
  list_glue_databases: "Databases",
  list_glue_tables: "Tables",
  get_glue_table: "Table details",
  list_athena_workgroups: "Workgroups",
  compare_table_freshness: "Compare table freshness"
};

export function toolCategory(tool: { name: string; category: string } | undefined) {
  if (!tool) return "missing";
  return tool.category === "emr" && tool.name.includes("_log_") ? "logs" : tool.category;
}

export function toolPolicyLabel(name: string, category: string) {
  if (name === "propose_rerun_job") return "Requires approval";
  if (category === "dbhub" || name === "execute_athena_sql") return "SQL policy";
  return category === "missing" ? "—" : "Read only";
}
