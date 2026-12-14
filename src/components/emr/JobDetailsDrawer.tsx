import {
  ArrowRight, ChevronLeft, ChevronRight, Copy, Download, Ellipsis, ExternalLink,
  FileText, Maximize, Minimize, Play, TriangleAlert, X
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
import type { AwsDescribedJobRun, JobRunSummary, JobState } from "@/types/domain";

const tabs = [
  ["overview", "Overview"],
  ["parameters", "Parameters"],
  ["configuration", "Configuration"],
  ["identity", "Permissions and identity"],
  ["json", "Raw JSON"]
] as const;

const states: Record<JobState, [string, string]> = {
  PENDING: ["Pending", "bg-secondary text-muted-foreground"],
  SUBMITTED: ["Submitted", "bg-secondary text-muted-foreground"],
  RUNNING: ["Running", "bg-blue-50 text-blue-800"],
  COMPLETED: ["Success", "bg-emerald-50 text-emerald-800"],
  FAILED: ["Failed", "bg-red-50 text-red-800"],
  CANCEL_PENDING: ["Cancelling", "bg-secondary text-muted-foreground"],
  CANCELLED: ["Cancelled", "bg-secondary text-muted-foreground"]
};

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
  onRerun?: (job: JobRunSummary, detail: AwsDescribedJobRun) => void;
  rerunPending: boolean;
  onOpenS3?: (uri: string) => void;
}

export function JobDetailsDrawer({
  job, width, onResize, onClose, onRestoreFocus, index, count, onStep, onOpenLogs, onRerun, rerunPending, onOpenS3
}: DrawerProps) {
  const t = useT();
  const locale = localeTag(useLocale());
  const { data: account } = useActiveAwsAccount();
  const query = useDescribeJobRun(job.id, job.virtualClusterId);
  const detail = query.data;
  const state = detail?.state;
  const stateStyle = state && states[state];
  const cancel = useCancelJobRun();
  const [tab, setTab] = useState<string>("overview");
  const [full, setFull] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const drag = useRef<{ start: number; width: number } | undefined>(undefined);
  const scroll = useRef<HTMLDivElement>(null);
  const spark = useMemo(() => liveSparkSubmitDriver(detail), [detail]);
  const sqlParameters = sparkSqlParameters(detail?.jobDriver);
  const options = useMemo(() => parseSparkSubmitOptions(spark?.sparkSubmitParameters), [spark?.sparkSubmitParameters]);
  const configuration = useMemo(() => configurationEntries(detail?.configurationOverrides, options.conf),
    [detail?.configurationOverrides, options]);
  const tags = useMemo(() => configurationEntries(detail?.tags), [detail?.tags]);
  const args = spark?.entryPointArguments ?? [];
  const s3Path = spark && parseS3ObjectUri(spark.entryPoint);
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
  const formatDate = (value?: string, timeOnly?: boolean) => {
    if (!value) return;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return;
    return timeOnly ? date.toLocaleTimeString(locale, { hour12: false }) : date.toLocaleString(locale);
  };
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
    <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={label} title={label}
      onClick={() => void copy(text)}>
      <Copy />
    </Button>
  );

  const entryFile = spark && (
    <div className="flex items-center gap-2">
      <FileText className="size-4 shrink-0 text-muted-foreground" />
      <code className="min-w-0 flex-1 break-all text-xs">{spark.entryPoint}</code>
      {s3Path && onOpenS3 ? (
        <Button variant="ghost" size="icon" className="size-7 shrink-0" title={t("Open in S3 Browser")}
          aria-label={t("Open in S3 Browser")} onClick={() => onOpenS3(spark.entryPoint)}>
          <ExternalLink />
        </Button>
      ) : null}
      {copyIcon(spark.entryPoint, t("Copy path"))}
    </div>
  );

  const changeTab = (value: string) => {
    setTab(value);
    scroll.current?.scrollTo?.({ top: 0 });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="left-auto right-0 top-0 flex h-dvh max-h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-y-0 border-r-0 bg-card p-0 shadow-sm sm:max-w-none [&_button>svg]:size-4"
        overlayClassName="bg-black/15"
        showCloseButton={false}
        style={{ width: full ? "100vw" : `min(${width}px, 100vw)` }}
        onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus(); }}
        onKeyDown={(event) => {
          const target = event.target as HTMLElement;
          if (confirm || event.defaultPrevented || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey ||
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
            <Button variant="ghost" size="icon" className="size-8" aria-label={t("Previous job")} disabled={index <= 0}
              onClick={() => step(-1)}><ChevronLeft /></Button>
            <span className="min-w-12 text-center text-xs text-muted-foreground tabular-nums">
              {index >= 0 ? `${index + 1} / ${count}` : t("Outside this page")}
            </span>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t("Next job")} disabled={index < 0 || index + 1 >= count}
              onClick={() => step(1)}><ChevronRight /></Button>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="size-8" aria-label={t(full ? "Exit full screen" : "Full screen")}
              onClick={() => setFull(!full)}>{full ? <Minimize /> : <Maximize />}</Button>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t("Close")} onClick={onClose}><X /></Button>
          </div>
        </header>

        <div className="shrink-0 space-y-3 px-6 pt-4 pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 text-xl font-bold break-all">{detail?.name ?? job.name}</h2>
              {stateStyle ? <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold", stateStyle[1])}>
                <span aria-hidden className={cn("size-1.5 rounded-full bg-current", state === "RUNNING" && "motion-safe:animate-pulse")} />
                {t(stateStyle[0])}
              </span> : null}
            </div>
            {timing ? (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                <JobRunDuration job={timing} now={now} />
                {start && detail?.finishedAt ? <span>{formatDate(start, true)} → {formatDate(detail.finishedAt, true)}</span> : null}
                {detail?.createdAt ? <span>{formatDate(detail.createdAt)}</span> : null}
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenLogs ? <Button size="sm" className="h-8" onClick={() => onOpenLogs(job)}><FileText />{t("View logs")}</Button> : null}
            {onRerun && detail && (state === "FAILED" || state === "CANCELLED") ? (
              <Button size="sm" variant="outline" className="h-8" disabled={rerunPending || (!job.sourceRequest && !spark)}
                onClick={() => onRerun(job, detail)}><Play />{t("Rerun")}</Button>
            ) : null}
            <Button size="sm" variant="outline" className="h-8" aria-label={t("Copy Job ID")}
              onClick={() => void copy(job.id, "Job ID copied.")}><Copy />{t("Copy ID")}</Button>
            {state === "RUNNING" ? (
              <Button size="sm" variant="outline" className="h-8 text-red-800" disabled={cancel.isPending}
                onClick={() => setConfirm(true)}>{t("Kill")}</Button>
            ) : null}
            <Popover>
              <PopoverTrigger asChild>
                <Button size="icon" variant="outline" className="size-8" aria-label={t("More actions")}><Ellipsis /></Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-auto p-1">
                <Button variant="ghost" size="sm" className="min-h-7" disabled={!account || downloading}
                  onClick={() => void download()}><Download />{t("Download JSON")}</Button>
              </PopoverContent>
            </Popover>
          </div>
          {state === "FAILED" ? (
            <section aria-label={t("Failure Reason")} className="flex gap-2.5 rounded-[10px] border border-red-200! bg-red-50 p-3">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-red-800" />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-red-800">
                  {detail?.failureReason ? <code>{detail.failureReason}</code> : null}
                  <span>{t("Failure Reason")}</span>
                </div>
                <p className="text-sm break-words">{detail?.stateDetails ?? t("AWS did not return failure details.")}</p>
                {onOpenLogs ? (
                  <Button variant="link" size="sm" className="h-7 p-0 text-red-800" onClick={() => onOpenLogs(job, "driver")}>
                    {t("View driver logs")}<ArrowRight />
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>

        <Tabs value={tab} onValueChange={changeTab} className="flex min-h-0 flex-1 flex-col">
          <TabsList aria-label={t("Job details")} className="mx-6 h-11 shrink-0 justify-start gap-3 overflow-x-auto rounded-none border-b bg-transparent p-0">
            {tabs.map(([key, label]) => (
              <TabsTrigger key={key} value={key}
                className="h-full shrink-0 rounded-none border-b-2 border-b-transparent! px-1 text-xs data-[state=active]:border-b-primary! data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none">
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
              <TabsContent value="overview" className="mt-0 space-y-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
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
                  <section className="space-y-2 rounded-lg border bg-muted/50 p-3">
                    <h3 className="text-sm font-semibold">{t("Entry file")}</h3>
                    {entryFile}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-1 text-xs text-muted-foreground">
                  <span>{t("{args} entry arguments · {files} py-files", { args: args.length, files: options.pyFiles.length })}</span>
                      <Button variant="link" size="sm" className="h-7 p-0" onClick={() => changeTab("parameters")}>
                        {t("View parameters")}<ArrowRight />
                      </Button>
                    </div>
                  </section>
                ) : null}
              </TabsContent>
              <TabsContent value="parameters" className="mt-0 space-y-4">
                {sqlParameters ? (
                  <Section title={t("Spark SQL parameters")} count={1}>
                    <div className="flex items-center gap-2 rounded-lg border bg-muted/50 p-3">
                      <code className="min-w-0 flex-1 text-xs break-all whitespace-pre-wrap">{sqlParameters}</code>
                      {copyIcon(sqlParameters, t("Copy {field}", { field: t("Spark SQL parameters") }))}
                    </div>
                  </Section>
                ) : entryFile ? (
                  <>
                    <Section title={t("Entry file")} count={1}>
                      <div className="rounded-lg border bg-muted/50 p-3">{entryFile}</div>
                    </Section>
                    <ValueList label={t("Entry arguments")} values={args} numbered copyIcon={copyIcon} />
                    <ValueList label="--py-files" values={options.pyFiles} copyIcon={copyIcon} />
                    {spark.sparkSubmitParameters ? <details className="rounded-lg border p-3">
                      <summary className="min-h-7 cursor-pointer text-sm font-medium">{t("Spark submit parameters")}</summary>
                      <code className="text-xs break-all whitespace-pre-wrap">{spark.sparkSubmitParameters}</code>
                    </details> : null}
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
    <dt className="mb-1 text-xs text-muted-foreground">{label}</dt>
    <dd className="flex min-h-6 items-center gap-1">
      <span className={cn("min-w-0 break-all", code && "font-mono text-xs")}>{value}</span>{action}
    </dd>
  </div>;
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return <section className="space-y-2">
    <h3 className="flex items-center gap-2 text-sm font-semibold">{title}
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
    <List className="divide-y overflow-hidden rounded-lg border">
      {values.map((value, index) => <li key={index} className="flex min-h-9 items-center gap-2 px-2">
        {numbered ? <span className="min-w-5 rounded bg-muted text-center text-xs">{index + 1}</span>
          : <FileText className="size-4 shrink-0 text-muted-foreground" />}
        <code className="min-w-0 flex-1 py-1 text-xs break-all whitespace-pre-wrap">{value}</code>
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
          <TableRow key={index}><TableCell className="font-mono text-xs break-all whitespace-normal">{key}</TableCell>
            <TableCell className="font-mono text-xs break-all whitespace-pre-wrap">{value}</TableCell></TableRow>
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
      <Button variant="outline" size="sm" onClick={() => onCopy(raw)}><Copy />{t("Copy JSON")}</Button>
    </div>
    {search ? <p role="status" className="text-xs text-muted-foreground">{t("{count} matches", { count: (parts.length - 1) / 2 })}</p> : null}
    <details open className="rounded-lg border bg-muted/50 p-3">
      <summary className="min-h-7 cursor-pointer text-sm font-medium">DescribeJobRun</summary>
      <pre className="font-mono text-xs break-all whitespace-pre-wrap">
        {parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part}</Fragment>)}
      </pre>
    </details>
  </div>;
}
