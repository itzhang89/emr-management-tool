import { JobStateLabel } from "@/components/emr/JobStateLabel";
import {
  ArrowRight, ChevronLeft, ChevronRight, Copy, Download, Ellipsis, ExternalLink,
  FileText, Maximize, Minimize, Play, Sparkles, TriangleAlert, X
} from "lucide-react";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { JobRunDuration, useJobRunClock } from "@/components/emr/JobRunDuration";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useCancelJobRun, useDescribeJobRun } from "@/hooks/useEmr";
import { localeTag, useLocale, useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatAppError } from "@/services/appErrorMessage";
import { emrService } from "@/services/emrService";
import { saveTextFile } from "@/services/fileDownload";
import { configurationEntries, parseSparkSubmitOptions, sparkSqlParameters } from "@/services/jobDetailDisplay";
import { parseS3ObjectUri } from "@/services/s3PathUtils";
import { liveSparkSubmitDriver } from "@/services/startJobPayload";
import type { AwsDescribedJobRun, JobRunSummary } from "@/types/domain";

const tabs = [
  ["overview", "Overview"],
  ["parameters", "Parameters"],
  ["configuration", "Configuration"],
  ["identity", "Permissions and identity"],
  ["json", "Raw JSON"]
] as const;

const actionIcon = "size-4 shrink-0 stroke-[1.75]";
const inlineIcon = "size-3.5 shrink-0 stroke-[1.75]";
const iconButton = "shrink-0 text-muted-foreground hover:text-foreground";
const detailCard = "rounded-[10px] border bg-muted/50 p-4";
const failureAction = "h-7 px-0 text-red-800";

interface DrawerProps {
  job: JobRunSummary;
  width: number;
  onResize: (width: number) => void;
  onClose: () => void;
  onRestoreFocus: () => void;
  index: number;
  count: number;
  onStep: (direction: -1 | 1) => void;
  onOpenLogs?: (job: JobRunSummary, preferredLog?: "driver") => void;
  onAnalyze?: (job: JobRunSummary) => void;
  onRerun?: (job: JobRunSummary, detail: AwsDescribedJobRun) => void;
  rerunPending: boolean;
  onOpenS3?: (uri: string) => void;
}

export function JobDetailsDrawer({
  job, width, onResize, onClose, onRestoreFocus, index, count, onStep, onOpenLogs, onAnalyze, onRerun, rerunPending, onOpenS3
}: DrawerProps) {
  const t = useT();
  const locale = localeTag(useLocale());
  const { data: account } = useActiveAwsAccount();
  const query = useDescribeJobRun(job.id, job.virtualClusterId);
  const detail = query.data;
  const state = detail?.state;
  const cancel = useCancelJobRun();
  const [tab, setTab] = useState<string>("overview");
  const [full, setFull] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const drag = useRef<{ start: number; width: number } | undefined>(undefined);
  const scroll = useRef<HTMLDivElement>(null);
  const spark = useMemo(() => liveSparkSubmitDriver(detail), [detail]);
  const submitParameters = spark?.sparkSubmitParameters;
  const sqlParameters = sparkSqlParameters(detail?.jobDriver);
  const options = useMemo(() => parseSparkSubmitOptions(submitParameters), [submitParameters]);
  const configuration = useMemo(() => configurationEntries(detail?.configurationOverrides, options.conf),
    [detail?.configurationOverrides, options]);
  const tags = useMemo(() => configurationEntries(detail?.tags), [detail?.tags]);
  const args = spark?.entryPointArguments ?? [];
  const entryPoint = spark?.entryPoint ?? "";
  const fileNameStart = entryPoint.lastIndexOf("/") + 1;
  const directory = entryPoint.slice(0, fileNameStart);
  const fileName = entryPoint.slice(fileNameStart);
  const s3Path = parseS3ObjectUri(entryPoint);
  const start = detail?.startedAt;
  const now = useJobRunClock(state === "RUNNING");
  const created = detail?.createdAt;
  const timingStart = created ?? start;
  const timing = state && timingStart
    ? { state, createdAt: timingStart, startedAt: start, finishedAt: detail?.finishedAt }
    : undefined;
  const step = (direction: -1 | 1) => {
    if (index < 0 || index + direction < 0 || index + direction >= count) return;
    setConfirm(false);
    scroll.current?.scrollTo?.({ top: 0 });
    onStep(direction);
  };
  const formatDate = (value?: string, part?: "time" | "date") => {
    if (!value) return;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return;
    if (part === "time") return date.toLocaleTimeString(locale, { hour12: false });
    if (part === "date") return date.toLocaleDateString(locale);
    return date.toLocaleString(locale);
  };
  const finished = detail?.finishedAt;
  const startDay = formatDate(start, "date");
  const sameDay = startDay && startDay === formatDate(finished, "date");
  const startLabel = formatDate(start, sameDay ? "time" : undefined);
  const finishLabel = formatDate(finished, sameDay ? "time" : undefined);
  const timeRange = startLabel && finishLabel ? `${startLabel} → ${finishLabel}` : undefined;
  const metaDate = timeRange ? (sameDay ? startDay : undefined) : formatDate(created ?? start);
  const parameterCounts = [
    args.length > 0 ? t("{count} entry arguments", { count: args.length }) : undefined,
    options.pyFiles.length > 0 ? t("{count} py-files", { count: options.pyFiles.length }) : undefined
  ].filter(Boolean);
  const download = async () => {
    if (!account || downloading) return;
    setDownloading(true);
    try {
      const raw = await emrService.describeJobRunJson(job.id, job.virtualClusterId, account.id);
      const target = await saveTextFile(`${job.id}-description.json`, raw);
      if (target) toast.success(t("Saved to {path}", { path: target }));
    } catch (error) {
      toast.error(formatAppError(error, "Job operation failed."));
    } finally {
      setDownloading(false);
    }
  };

  const copy = async (value: string, message = "Copied.") => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t(message));
    } catch (error) {
      toast.error(formatAppError(error, "Could not copy to the clipboard."));
    }
  };

  const copyIcon = (text: string, label: string) => (
    <Button type="button" variant="ghost" size="icon" className={cn("size-7", iconButton)} aria-label={label} title={label}
      onClick={() => void copy(text)}>
      <Copy className={inlineIcon} />
    </Button>
  );

  const entryFile = spark && (
    <div className="flex min-w-0 items-center gap-2">
      <FileText className={cn(inlineIcon, "text-muted-foreground")} />
      <Button type="button" variant="ghost" size="sm" className="group h-auto min-h-7 min-w-0 justify-start gap-2 px-0 text-left"
        aria-label={t("Copy path")} title={entryPoint} onClick={() => void copy(entryPoint)}>
        <code className="flex min-w-0 items-center font-mono text-[13px]">
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{directory}</span>
          <span className="max-w-full flex-none overflow-x-auto whitespace-nowrap text-foreground">{fileName}</span>
        </code>
        <Copy className={cn(inlineIcon, "text-muted-foreground group-hover:text-foreground")} />
      </Button>
      {s3Path && onOpenS3 ? (
        <Button variant="ghost" size="icon" className={cn("size-7", iconButton)} title={t("Open in S3 Browser")}
          aria-label={t("Open in S3 Browser")} onClick={() => onOpenS3(entryPoint)}>
          <ExternalLink className={inlineIcon} />
        </Button>
      ) : null}
    </div>
  );

  const changeTab = (value: string) => {
    setTab(value);
    scroll.current?.scrollTo?.({ top: 0 });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="left-auto right-0 top-0 flex h-dvh max-h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-y-0 border-r-0 bg-card p-0 font-sans text-sm shadow-sm sm:max-w-none"
        overlayClassName="bg-black/15"
        showCloseButton={false}
        style={{ width: full ? "100vw" : `min(${width}px, 100vw)` }}
        onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
        onKeyDown={(event) => {
          const target = event.target as HTMLElement;
          if (confirm || moreOpen || event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey ||
              event.altKey || target.closest("input, textarea, select, [contenteditable], [role=dialog] [role=dialog]")) return;
          const shortcut = event.key.toLowerCase();
          if (shortcut === "j" || shortcut === "k") {
            event.preventDefault();
            step(shortcut === "j" ? 1 : -1);
          }
          const item = /^[1-5]$/.test(shortcut) ? tabs[Number(shortcut) - 1] : undefined;
          if (item) { event.preventDefault(); changeTab(item[0]); }
        }}
      >
        <DialogTitle className="sr-only">{t("Job run details")}</DialogTitle>
        <DialogDescription className="sr-only">{job.name}</DialogDescription>
        {!full ? (
          <div role="separator" tabIndex={0} aria-label={t("Resize job details panel")} aria-orientation="vertical"
            aria-valuemin={480} aria-valuemax={720} aria-valuenow={width}
            className="absolute inset-y-0 left-0 z-10 w-2 cursor-col-resize touch-none hover:bg-primary/15 focus-visible:bg-primary/15"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { start: event.clientX, width };
            }}
            onPointerMove={(event) => { if (drag.current) onResize(drag.current.width + drag.current.start - event.clientX); }}
            onLostPointerCapture={() => { drag.current = undefined; }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              onResize(width + (event.key === "ArrowLeft" ? 16 : -16));
            }}
          />
        ) : null}
        <header className="flex h-[52px] shrink-0 items-center justify-between border-b px-4">
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className={cn("size-8", iconButton)} aria-label={t("Previous job")} disabled={index <= 0}
              onClick={() => step(-1)}><ChevronLeft className={actionIcon} /></Button>
            <span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums">
              {index >= 0 ? `${index + 1} / ${count}` : t("Outside this page")}
            </span>
            <Button variant="ghost" size="icon" className={cn("size-8", iconButton)} aria-label={t("Next job")} disabled={index < 0 || index + 1 >= count}
              onClick={() => step(1)}><ChevronRight className={actionIcon} /></Button>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className={cn("size-8", iconButton)} aria-label={t(full ? "Exit full screen" : "Full screen")}
              onClick={() => setFull(!full)}>{full ? <Minimize className={actionIcon} /> : <Maximize className={actionIcon} />}</Button>
            <Button variant="ghost" size="icon" className={cn("size-8", iconButton)} aria-label={t("Close")} onClick={onClose}><X className={actionIcon} /></Button>
          </div>
        </header>

        <div className="shrink-0 space-y-3 px-6 pt-4 pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 text-xl font-bold tracking-[-0.01em] text-secondary-foreground wrap-anywhere">{detail?.name ?? job.name}</h2>
              {state ? <JobStateLabel state={state} pill /> : null}
            </div>
            {timing ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 tabular-nums">
                <span className="font-semibold text-secondary-foreground"><JobRunDuration job={timing} now={now} /></span>
                {[timeRange, metaDate].filter(Boolean).map((value, index) => (
                  <span key={index} className="inline-flex items-baseline gap-2">
                    <span aria-hidden="true">·</span>{value}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenLogs ? <Button size="sm" className="h-8" onClick={() => onOpenLogs(job)}><FileText className={actionIcon} />{t("View logs")}</Button> : null}
            {onRerun && detail && (state === "FAILED" || state === "CANCELLED") ? (
              <Button size="sm" variant="outline" className="h-8" disabled={rerunPending || (!job.sourceRequest && !spark)}
                onClick={() => onRerun(job, detail)}><Play className={cn(actionIcon, "text-muted-foreground")} />{t("Rerun")}</Button>
            ) : null}
            <Popover open={moreOpen} onOpenChange={setMoreOpen}>
              <PopoverTrigger asChild>
                <Button size="icon" variant="outline" className={cn("size-8", iconButton)} aria-label={t("More actions")}><Ellipsis className={actionIcon} /></Button>
              </PopoverTrigger>
              <PopoverContent align="end" aria-label={t("More actions")} className="flex w-auto flex-col p-1">
                <Button variant="ghost" size="sm" className="min-h-7 justify-start" onClick={() => {
                  setMoreOpen(false);
                  void copy(job.id, "Job ID copied.");
                }}><Copy className={cn(actionIcon, "text-muted-foreground")} />{t("Copy ID")}</Button>
                <Button variant="ghost" size="sm" className="min-h-7 justify-start" disabled={!account || downloading}
                  onClick={() => void download()}><Download className={cn(actionIcon, "text-muted-foreground")} />{t("Download JSON")}</Button>
              </PopoverContent>
            </Popover>
            {state === "RUNNING" ? (
              <Button size="sm" variant="outline" className="ml-auto h-8 border-red-200 text-red-800 hover:bg-red-50 hover:text-red-800"
                disabled={cancel.isPending} onClick={() => setConfirm(true)}>{t("Kill")}</Button>
            ) : null}
          </div>
          {(state ?? job.state) === "FAILED" ? (
            <section aria-label={t("Failure Reason")} className="flex gap-2.5 rounded-[10px] border border-red-200! bg-red-50 p-3">
              <TriangleAlert className={cn(actionIcon, "mt-0.5 text-red-800")} />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-red-800">
                  {detail?.failureReason ? <code>{detail.failureReason}</code> : null}
                  <span>{t("Failure Reason")}</span>
                </div>
                {detail ? <p className="text-sm wrap-anywhere">{detail.stateDetails ?? t("AWS did not return failure details.")}</p> : null}
                {onOpenLogs || onAnalyze ? (
                  <div className="flex flex-wrap items-center gap-x-4">
                    {onOpenLogs ? (
                      <Button variant="link" size="sm" className={failureAction} onClick={() => onOpenLogs(job, "driver")}>
                        {t("View driver logs")}<ArrowRight className={inlineIcon} />
                      </Button>
                    ) : null}
                    {onAnalyze ? (
                      <Button variant="link" size="sm" className={failureAction} onClick={() => onAnalyze(job)}>
                        <Sparkles className={inlineIcon} />{t("AI analysis")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>

        <Tabs value={tab} onValueChange={changeTab} className="flex min-h-0 flex-1 flex-col">
          <TabsList aria-label={t("Job details")} className="mx-6 h-11 shrink-0 justify-start gap-5 overflow-x-auto rounded-none border-b bg-transparent p-0">
            {tabs.map(([key, label]) => (
              <TabsTrigger key={key} value={key}
                className="h-full shrink-0 rounded-none border-b-2 border-b-transparent! px-0 text-sm transition-none data-[state=active]:border-b-primary! data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none">
                {t(label)}
              </TabsTrigger>
            ))}
          </TabsList>
          <div ref={scroll} className="min-h-0 flex-1 overflow-auto px-6 py-4">
            {query.isLoading ? <p role="status" className="text-sm text-muted-foreground">{t("Loading job details...")}</p> : null}
            {query.error ? (
              <div role="alert" className="rounded-md border border-red-200! bg-red-50 p-3 text-sm text-red-800">
                <p>{formatAppError(query.error, "Job operation failed.")}</p>
                <Button size="sm" variant="outline" className="mt-2 h-7" onClick={() => void query.refetch()}>{t("Retry")}</Button>
              </div>
            ) : null}
            {detail ? <>
              <TabsContent value="overview" className="mt-0 space-y-6">
                <dl className="grid grid-cols-2 gap-x-5 gap-y-2 text-sm">
                  <Field label={t("Created Time")} value={formatDate(detail.createdAt)} />
                  <Field label={t("Started")} value={formatDate(start)} />
                  <Field label={t("Finished")} value={formatDate(detail.finishedAt)} />
                  <Field label="Job Run ID" value={job.id} code action={copyIcon(job.id, t("Copy Job Run ID"))} />
                  <Field label={t("Virtual Cluster ID")} value={job.virtualClusterId} code
                    action={copyIcon(job.virtualClusterId, t("Copy virtual cluster ID"))} />
                  <Field label={t("Release Label")} value={detail.releaseLabel} code />
                  <Field label={t("Retry Attempts")} value={detail.retryPolicyExecution?.currentAttemptCount} />
                  <Field label={t("Maximum Attempts")} value={detail.retryPolicyConfiguration?.maxAttempts} />
                </dl>
                {state !== "FAILED" && detail.stateDetails ? <dl className="text-sm"><Field label={t("State Details")} value={detail.stateDetails} /></dl> : null}
                {entryFile ? (
                  <section className={cn(detailCard, "space-y-1")}>
                    <h3 className="text-xs font-normal text-muted-foreground">{t("Entry file")}</h3>
                    {entryFile}
                    <div className="flex flex-wrap items-center gap-x-2 border-t pt-1 text-xs text-muted-foreground">
                      {parameterCounts.length > 0 ? <span>{parameterCounts.join(" · ")}</span> : null}
                      <Button variant="link" size="sm" className="ml-auto h-7 p-0" onClick={() => changeTab("parameters")}>
                        {t("View parameters")}<ArrowRight className={inlineIcon} />
                      </Button>
                    </div>
                  </section>
                ) : null}
              </TabsContent>
              <TabsContent value="parameters" className="mt-0 space-y-6">
                {sqlParameters ? (
                  <Section title={t("Spark SQL parameters")} count={1}>
                    <div className={cn(detailCard, "flex items-center gap-2")}>
                      <code className="min-w-0 flex-1 font-mono text-[13px] wrap-anywhere whitespace-pre-wrap">{sqlParameters}</code>
                      {copyIcon(sqlParameters, t("Copy {field}", { field: t("Spark SQL parameters") }))}
                    </div>
                  </Section>
                ) : entryFile ? (
                  <>
                    <Section title={t("Entry file")} count={1}>
                      <div className={detailCard}>{entryFile}</div>
                    </Section>
                    <ValueList label={t("Entry arguments")} values={args} numbered copyIcon={copyIcon} />
                    <ValueList label="--py-files" values={options.pyFiles} copyIcon={copyIcon} />
                    {submitParameters && options.lines.length > 0 ? (
                      <details className={cn(detailCard, "py-2")}>
                        <summary className="min-h-7 cursor-pointer text-sm leading-7 text-muted-foreground hover:text-foreground">
                          {t("Spark submit parameters")}
                        </summary>
                        <div className="border-t pb-1">
                          <ul className="divide-y">
                            {options.lines.map((line, index) => (
                              <li key={index} className="py-2">
                                <code className="block font-mono text-[13px] leading-5 wrap-anywhere whitespace-pre-wrap">{line}</code>
                              </li>
                            ))}
                          </ul>
                          <div className="flex justify-end border-t pt-1">
                            <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-muted-foreground hover:text-foreground"
                              onClick={() => void copy(submitParameters)}>
                              <Copy className={inlineIcon} />{t("Copy original parameters")}
                            </Button>
                          </div>
                        </div>
                      </details>
                    ) : null}
                  </>
                ) : <p className="text-sm text-muted-foreground">{t("AWS did not return a Spark submit entry file.")}</p>}
              </TabsContent>
              <TabsContent value="configuration" className="mt-0" key={`configuration:${job.id}`}>
                <ConfigurationTable entries={configuration} />
              </TabsContent>
              <TabsContent value="identity" className="mt-0">
                <dl className="grid gap-3 text-sm">
                  {([
                    ["ARN", detail.arn], [t("Execution Role"), detail.executionRoleArn],
                    [t("Created By"), detail.createdBy], [t("Client Token"), detail.clientToken]
                  ] as const).map(([label, value]) => (
                    <Field key={label} label={label} value={value} code action={value && copyIcon(value, t("Copy {field}", { field: label }))} />
                  ))}
                  {tags.map(([key, value]) => <Field key={key} label={key} value={value} code />)}
                </dl>
                {!detail.arn && !detail.executionRoleArn && !detail.createdBy && !detail.clientToken && !tags.length
                  ? <p className="text-sm text-muted-foreground">{t("AWS did not return identity information.")}</p> : null}
              </TabsContent>
              <TabsContent value="json" className="mt-0" key={`json:${job.id}`}>
                {query.rawJson ? <RawJson raw={query.rawJson} onCopy={(text) => void copy(text)} /> : null}
              </TabsContent>
            </> : null}
          </div>
        </Tabs>
        <footer className="flex h-10 shrink-0 items-center gap-4 border-t px-6 text-xs text-muted-foreground [&_kbd]:rounded [&_kbd]:border [&_kbd]:bg-muted/50 [&_kbd]:px-1">
          <span><kbd>J</kbd> <kbd>K</kbd> {t("Switch jobs")}</span>
          <span><kbd>1–5</kbd> {t("Switch detail tabs")}</span>
          <span><kbd>Esc</kbd> {t("Close")}</span>
        </footer>

        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogContent>
            <DialogTitle>{t("Terminate job?")}</DialogTitle>
            <DialogDescription>
              {t("Terminate {job} in AWS account {account} ({region})?", {
                job: detail?.name ?? job.name, account: account?.name ?? "", region: account?.region ?? ""
              })}
            </DialogDescription>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(false)}>{t("Cancel")}</Button>
              <Button variant="destructive" disabled={!account || state !== "RUNNING" || cancel.isPending}
                onClick={() => cancel.mutate({ id: job.id, virtualClusterId: job.virtualClusterId }, {
                  onSuccess: () => {
                    setConfirm(false);
                    toast.success(t("Kill requested."));
                    void query.refetch();
                  },
                  onError: (error) => toast.error(formatAppError(error, "Job operation failed."))
                })}>{t("Kill")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, value, code, action }: { label: string; value?: string | number; code?: boolean; action?: ReactNode }) {
  if (value == null || value === "") return null;
  return <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="flex min-h-5 items-center gap-1">
      <span className={cn("min-w-0 wrap-anywhere", code && "font-mono text-[13px]")}>{value}</span>{action}
    </dd>
  </div>;
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return <section className="space-y-2">
    <h3 className="flex items-center gap-2 text-xs font-normal text-muted-foreground">{title}
      <span className="rounded-md bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">{count}</span>
    </h3>
    {children}
  </section>;
}

function ValueList({ label, values, numbered, copyIcon }: {
  label: string; values: string[]; numbered?: boolean; copyIcon: (value: string, label: string) => ReactNode;
}) {
  const t = useT();
  if (!values.length) return null;
  const List = numbered ? "ol" : "ul";
  return <Section title={label} count={values.length}>
    <List className="divide-y overflow-hidden rounded-[10px] border">
      {values.map((value, index) => <li key={index} className="flex min-h-9 items-center gap-2 px-2">
        {numbered ? <span className="min-w-5 rounded bg-muted text-center text-xs">{index + 1}</span>
          : <FileText className={cn(inlineIcon, "text-muted-foreground")} />}
        <code className="min-w-0 flex-1 py-1 font-mono text-[13px] wrap-anywhere whitespace-pre-wrap">{value}</code>
        {copyIcon(value, t("Copy item {number}", { number: index + 1 }))}
      </li>)}
    </List>
  </Section>;
}

function ConfigurationTable({ entries }: { entries: [string, string][] }) {
  const t = useT();
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const filtered = entries.filter((entry) => entry.some((value) => value.toLowerCase().includes(needle)));
  if (!entries.length) return <p className="text-sm text-muted-foreground">{t("AWS did not return configuration values.")}</p>;
  return <div className="space-y-2">
    <Input type="search" aria-label={t("Filter configuration")} placeholder={t("Filter configuration")} value={filter}
      onChange={(event) => setFilter(event.target.value)} />
    <Table className="table-fixed">
      <TableHeader><TableRow><TableHead>{t("Key")}</TableHead><TableHead>{t("Value")}</TableHead></TableRow></TableHeader>
      <TableBody>
        {filtered.map(([key, value], index) => (
          <TableRow key={index}><TableCell className="font-mono text-[13px] wrap-anywhere whitespace-normal">{key}</TableCell>
            <TableCell className="font-mono text-[13px] wrap-anywhere whitespace-pre-wrap">{value}</TableCell></TableRow>
        ))}
      </TableBody>
    </Table>
    {!filtered.length ? <p className="text-sm text-muted-foreground">{t("No matching configuration values.")}</p> : null}
  </div>;
}

function RawJson({ raw, onCopy }: { raw: string; onCopy: (raw: string) => void }) {
  const t = useT();
  const [search, setSearch] = useState("");
  const displayed = raw;
  const parts = search ? displayed.split(new RegExp(`(${search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi")) : [displayed];
  return <div className="space-y-2">
    <div className="flex items-center gap-2">
      <Input type="search" aria-label={t("Search JSON")} placeholder={t("Search JSON")} value={search} onChange={(event) => setSearch(event.target.value)} />
      <Button variant="outline" size="sm" onClick={() => onCopy(raw)}><Copy className={cn(actionIcon, "text-muted-foreground")} />{t("Copy JSON")}</Button>
    </div>
    {search ? <p role="status" className="text-xs text-muted-foreground">{t("{count} matches", { count: (parts.length - 1) / 2 })}</p> : null}
    <details open className={detailCard}>
      <summary className="min-h-7 cursor-pointer text-sm font-medium">DescribeJobRun</summary>
      <pre className="font-mono text-[13px] wrap-anywhere whitespace-pre-wrap">
        {parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part}</Fragment>)}
      </pre>
    </details>
  </div>;
}
