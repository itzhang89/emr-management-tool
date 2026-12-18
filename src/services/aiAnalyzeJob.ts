import type { ChatSession, JobAnalysisContext } from "@/types/domain";
import { getEffectiveLocale } from "@/i18n/store";

export const EMR_ASSISTANT = "emr-failure-analysis";

export interface JobAnalyzeIntent {
  jobId: string;
  accountId?: string;
  jobName?: string;
  virtualClusterId?: string;
}

// A trailing run suffix, after a separator: a full date (optionally with a time
// in several spellings — "2026-08-31", "2026-08-31T03-00-00Z", "2026-08-31 03:00:00",
// "2026-08-31-030000"), a compact digit run like an epoch seconds / yyyyMMdd
// timestamp ("1693456789", "20260831", "20260831_030000"), or a shorthand yyMMdd
// date with an optional time ("_260903", "_260903_0245"). Anchored at the end and
// reapplied until nothing more falls off, so stacked spellings all reduce the name
// to its logical part.
const FULL_DATE_SUFFIX = "\\d{4}[-_.\\/]\\d{1,2}[-_.\\/]\\d{1,2}(?:[Tt _-]\\d{1,2}(?:[:._-]?\\d{1,2}){1,2}(?:Z|UTC)?)?";
// Listed before the shorthand date so "20260831" is read as a compact timestamp,
// not as a yyMMdd date that would leave "31" behind.
const COMPACT_SUFFIX = "\\d{8,14}(?:[-_.~]\\d{1,6})*";
const SHORT_DATE_SUFFIX = "\\d{6}(?:[Tt _-]\\d{1,6})?";
const TRAILING_RUN_SUFFIX = new RegExp(
  `(?:\\s*[-_~]\\s*|\\s+)(?:${FULL_DATE_SUFFIX}|${COMPACT_SUFFIX}|${SHORT_DATE_SUFFIX})\\s*$`
);

/**
 * Job name → conversation title. Strips trailing date/time run markers; a name
 * with no marker (or one that would become empty) is returned trimmed.
 */
export function jobSessionTitle(jobName?: string): string {
  const name = (jobName ?? "").trim();
  if (!name) return "";
  let previous = "";
  let current = name;
  while (current !== previous) {
    previous = current;
    current = current.replace(TRAILING_RUN_SUFFIX, "").trim();
  }
  return current || name;
}

export function jobTitleKey(title: string): string {
  return title.trim().toLowerCase();
}

export function jobGroupName(jobName: string | undefined, jobId: string): string {
  return jobSessionTitle(jobName) || jobId;
}

/** Whether a session's title is the same analyzed job as `title`. */
export function sameJobTitle(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return jobTitleKey(a) === jobTitleKey(b);
}

/** The question the assistant is sent for a failed job. */
export function jobAnalysisPrompt(intent: JobAnalyzeIntent, language = "en"): string {
  const scoped = intent.accountId && intent.virtualClusterId;
  if (language === "zh" || (language === "question" && getEffectiveLocale() === "zh")) {
    const cluster = intent.virtualClusterId ? `，虚拟集群 ${intent.virtualClusterId}` : "";
    const account = scoped ? `，仅使用账户 ${intent.accountId}` : "";
    return `请分析作业 ${intent.jobId}${cluster}${account} 的失败原因。按需检查控制器和 Driver 日志，给出关键证据、修复建议和是否适合重跑。`;
  }
  const cluster = intent.virtualClusterId ? ` in virtual cluster ${intent.virtualClusterId}` : "";
  const account = scoped ? ` Use only account ${intent.accountId}.` : "";
  return `Job ${intent.jobId}${cluster} failed.${account} Check controller and driver logs as needed. Explain the root cause, evidence, fixes and whether to rerun.`;
}

// A session owns one transcript. Group it by immutable AWS metadata, never by an editable title.
export function jobThreadKey(session: ChatSession) {
  const job = session.job;
  return job
    ? JSON.stringify([
        session.assistantId,
        job.accountId,
        job.region,
        job.virtualClusterId,
        jobTitleKey(jobGroupName(job.jobName, job.jobId))
      ])
    : session.id;
}

export function findJobAnalysis(sessions: ChatSession[], job: JobAnalysisContext) {
  return sessions.find(
    (s) =>
      s.assistantId === EMR_ASSISTANT &&
      s.job?.accountId === job.accountId &&
      s.job.region === job.region &&
      s.job.virtualClusterId === job.virtualClusterId &&
      s.job.jobId === job.jobId
  );
}

export function threadRows(sessions: ChatSession[], activeId: string | null) {
  const rows = new Map<string, ChatSession>();
  for (const session of sessions) {
    const key = jobThreadKey(session);
    if (!rows.has(key) || session.id === activeId) rows.set(key, session);
  }
  return [...rows.values()];
}

export function conversationTime(session: ChatSession) {
  return session.analyzedAt || session.updatedAt || session.createdAt || session.job?.createdAt || "";
}

export function jobRuns(sessions: ChatSession[], current: ChatSession) {
  const key = jobThreadKey(current);
  return sessions
    .filter((s) => s.job && jobThreadKey(s) === key)
    .sort((a, b) => (Date.parse(conversationTime(b)) || 0) - (Date.parse(conversationTime(a)) || 0));
}
