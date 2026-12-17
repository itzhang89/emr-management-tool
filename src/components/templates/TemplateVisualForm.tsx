import { ParameterEditorBody, parameterTextClass } from "./ParameterEditorBody";
import { useState, useRef, useEffect } from "react";
import { tauriClient } from "@/services/tauriClient";
import { parseS3ObjectUri } from "@/services/s3PathUtils";
import { GripVertical, Eye, FolderOpen, Plus, Trash2 } from "lucide-react";
import { TemplateChoice, type useEksReleases } from "./TemplateChoices";
import { TemplateOverrides } from "./TemplateOverrides";
import { S3PathPickerDialog } from "@/components/s3/S3PathPicker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TemplatePreviewClusterHelp } from "./TemplatePreviewClusterHelp";
import { useAccountTemplateVariables } from "@/hooks/useAccountTemplateVariables";
import { useClusterSelection } from "@/hooks/useClusterSelection";
import { useSubmitUser } from "@/hooks/useJobConfigTemplates";
import { useT } from "@/i18n";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { existingSparkDefaults, type SparkDefaultsPatch } from "@/services/templateSpark";
import {
  buildVariableMap,
  getDefaultCustomVariableValues,
  jobNameError,
  replaceTemplateVariables
} from "@/services/templateEngine";
import {
  dateSuffix,
  isTemplateObject,
  sparkDriverPath,
  sparkFormFlag,
  submitUserSuffix,
  templateNameToken
} from "@/services/templateForm";
import type { JobConfigTemplate, TemplateResolveContext } from "@/types/domain";
import { SparkParametersFields } from "./SparkParametersFields";

function S3FileField({
  label,
  value,
  onChange,
  onPicked,
  browsePath = value
}: {
  browsePath?: string;
  onPicked?: (path: string) => void;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          data-emr-field={label === t("Entry point") ? "entryPoint" : "sparkSubmitParameters"}
          aria-label={label}
          value={value}
          title={value}
          className="min-w-0 font-mono text-xs"
          placeholder="s3://bucket/path"
          onChange={(event) => onChange(event.target.value)}
        />
        {label !== "--packages" && (
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="shrink-0"
            aria-label={label + " · " + t("Browse S3")}
            onClick={() => setOpen(true)}
          >
            <FolderOpen className="size-4" />
          </Button>
        )}
      </div>
      {open && (
        <S3PathPickerDialog
          open={open}
          selectFile
          initialPath={browsePath.startsWith("s3://") ? browsePath : ""}
          onOpenChange={setOpen}
          onSelect={(path) => {
            onChange(path);
            onPicked?.(path);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function ArgumentsEditor({ values, onChange }: { values: string[]; onChange: (values: string[]) => void }) {
  const t = useT();
  const [batch, setBatch] = useState(false);
  const drag = useRef<number | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  function add(index: number) {
    const next = [...values];
    next.splice(index, 0, "");
    onChange(next);
    requestAnimationFrame(() => list.current?.querySelectorAll("input")[index]?.focus());
  }
  return (
    <div
      ref={list}
      className="space-y-1"
      onKeyDown={(event) => {
        if (!batch && event.shiftKey && event.key === "+" && !isImeComposing(event)) {
          event.preventDefault();
          add(values.length);
        }
      }}
    >
      <div className="flex items-center gap-2">
        <Label className="mr-auto">
          {t("Entry point arguments")} · {values.length}
        </Label>
        <Button variant="ghost" size="sm" className="w-24" onClick={() => setBatch(!batch)}>
          {t(batch ? "Table view" : "Batch edit")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className={batch ? "invisible" : undefined}
          aria-hidden={batch}
          disabled={batch}
          onClick={() => add(values.length)}
        >
          <Plus className="size-4" />
          {t("Add argument")}
        </Button>
      </div>
      <ParameterEditorBody textMode={batch} count={values.length}>
        {batch ? (
          <Textarea
            data-emr-field="entryPointArguments"
            aria-label={t("One argument per line")}
            placeholder={t("One argument per line")}
            className={parameterTextClass}
            value={values.join("\n")}
            onChange={(event) => onChange(event.target.value ? event.target.value.split("\n") : [])}
          />
        ) : !values.length ? (
          <p className="py-1 text-center text-table text-muted-foreground">
            {t("No arguments yet. Use Shift + + to add one.")}
          </p>
        ) : (
          values.map((value, index) => (
            <div
              key={index}
              className="group flex items-center gap-1"
              onDragOver={(event) => {
                if (drag.current !== undefined) event.preventDefault();
              }}
              onDrop={(event) => {
                if (drag.current === undefined) return;
                event.preventDefault();
                const next = [...values];
                next.splice(index, 0, ...next.splice(drag.current, 1));
                drag.current = undefined;
                onChange(next);
              }}
            >
              <span
                draggable
                className="flex cursor-grab items-center text-xs text-muted-foreground"
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", String(index));
                  drag.current = index;
                }}
                onDragEnd={() => {
                  drag.current = undefined;
                }}
              >
                <GripVertical className="size-3.5" />
                {index + 1}
              </span>
              <Input
                data-emr-field="entryPointArguments"
                title={value}
                aria-label={t("Argument {index}", { index: index + 1 })}
                value={value}
                className="h-8 min-w-0 font-mono text-xs"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !isImeComposing(event)) {
                    event.preventDefault();
                    const following = list.current?.querySelectorAll("input")[index + 1];
                    if (following) following.focus();
                    else event.currentTarget.blur();
                  }
                }}
                onPaste={(event) => {
                  const text = event.clipboardData.getData("text/plain");
                  if (!text.includes("\n")) return;
                  event.preventDefault();
                  const next = [...values];
                  next.splice(index, 1, ...text.replace(/\r?\n$/, "").split(/\r?\n/));
                  onChange(next);
                }}
                onChange={(event) => onChange(values.map((item, i) => (i === index ? event.target.value : item)))}
              />
              <Button
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground group-hover:text-foreground"
                aria-label={t("Remove argument")}
                onClick={() => onChange(values.filter((_, i) => i !== index))}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))
        )}
      </ParameterEditorBody>
    </div>
  );
}

const flags = ["--jars", "--py-files", "--files", "--packages"];
function Dependencies({
  parameters,
  change,
  invalid,
  openJson
}: {
  parameters: string;
  change: (text: string) => void;
  invalid: (key: string, value: boolean) => void;
  openJson: () => void;
}) {
  const t = useT();
  const [adding, setAdding] = useState("");
  const [invalidPath, setInvalidPath] = useState(false);
  const options = flags.map((flag) => ({ flag, option: sparkFormFlag(parameters, flag) }));
  const summary = options
    .filter(({ option }) => option?.value)
    .map(({ flag, option }) => flag + " · " + option?.value.split(",").length);
  return (
    <details className="border-t">
      <summary className="cursor-pointer py-2.5 font-semibold">
        {t("Dependency files")}{" "}
        <span className="float-right text-xs font-normal text-muted-foreground">
          {summary.join(" / ") || t("Unset")}
        </span>
      </summary>
      <div className="space-y-1 pb-2">
        {options.map(({ flag, option }) => {
          if (!option) return null;
          const paths = option.value ? option.value.split(",") : [];
          function commit(next: string[]) {
            change(option!.replace(next.filter(Boolean).join(",")));
            setAdding("");
            invalid("dependency", false);
          }
          return [...paths, ...(adding === flag ? [""] : [])].map((path, index) => (
            <div key={flag + index} className="grid grid-cols-[7rem_minmax(0,1fr)_2rem] items-center gap-2">
              <code className="text-xs">{flag}</code>
              <S3FileField
                label={flag}
                value={path}
                onChange={(value) => {
                  if (/[\s,'"\\]/.test(value)) {
                    setInvalidPath(true);
                    return;
                  }
                  setInvalidPath(false);
                  const next = [...paths];
                  next[index] = value;
                  if (!value) {
                    next.splice(index, 1);
                    commit(next);
                    setAdding(flag);
                    invalid("dependency", true);
                  } else commit(next);
                }}
              />
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("Remove dependency")}
                onClick={() => commit(paths.filter((_, i) => i !== index))}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ));
        })}
        {invalidPath && <p className="text-xs text-destructive">{t("Invalid dependency path")}</p>}
        {options.some((item) => !item.option) && (
          <Button variant="link" size="sm" onClick={openJson}>
            {t("Edit these complex parameters directly in JSON.")}
          </Button>
        )}
        <Select
          value=""
          disabled={!!adding}
          onValueChange={(key) => {
            setAdding(key);
            invalid("dependency", true);
          }}
        >
          <SelectTrigger className="h-8 w-fit">
            <SelectValue placeholder={t("Add dependency")} />
          </SelectTrigger>
          <SelectContent>
            {options.map(({ flag, option }) => (
              <SelectItem key={flag} disabled={!option} value={flag}>
                {flag}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </details>
  );
}

export function TemplateVisualForm({
  template,
  values,
  clusterId,
  catalog,
  invalid,
  changeOverrides,
  update,
  applySpark,
  openJson
}: {
  template: JobConfigTemplate;
  values?: TemplateResolveContext["customVariables"];
  clusterId?: string;
  catalog: ReturnType<typeof useEksReleases>;
  invalid: (key: string, invalid: boolean) => void;
  changeOverrides: (next: Record<string, unknown>) => void;
  update: (path: readonly string[], value: string | string[]) => void;
  applySpark: (value: string, defaults?: SparkDefaultsPatch) => void;
  openJson: () => void;
}) {
  const t = useT();
  const selection = useClusterSelection({ persist: false });
  const current = selection.running.find((item) => item.id === clusterId) ?? selection.current;
  const accountVariables = useAccountTemplateVariables(selection.account?.id);
  const user = useSubmitUser();
  const [customDate, setCustomDate] = useState(false);
  const [confirmation, setConfirmation] = useState<{ message: string; apply: () => void }>();
  const [pickedJar, setPickedJar] = useState<{ path: string; className: string }>();
  const [jarHint, setJarHint] = useState("");
  const [jarMode, setJarMode] = useState<boolean>();
  let payload: unknown;
  try {
    payload = JSON.parse(template.payloadTemplate);
  } catch {
    /* Keep invalid JSON editable in its source view. */
  }
  const job = isTemplateObject(payload) ? payload : undefined;
  const driver =
    isTemplateObject(job?.jobDriver) && isTemplateObject(job.jobDriver.sparkSubmitJobDriver)
      ? job.jobDriver.sparkSubmitJobDriver
      : undefined;
  const jarEntry = driver?.entryPoint;
  const submit = typeof driver?.sparkSubmitParameters === "string" ? driver.sparkSubmitParameters : "";
  const classOption = sparkFormFlag(submit, "--class");
  const currentClass = classOption?.value;
  const accountId = selection.account?.id;
  const latestSubmit = useRef(submit);
  latestSubmit.current = submit;
  useEffect(() => {
    if (!pickedJar) return;
    if (
      pickedJar.path !== jarEntry ||
      !accountId ||
      currentClass !== pickedJar.className ||
      currentClass.includes("${")
    ) {
      setPickedJar(undefined);
      setJarHint("");
      return;
    }
    const object = parseS3ObjectUri(pickedJar.path);
    if (!object) return;
    let cancelled = false;
    setJarHint(t("Checking JAR main class…"));
    void tauriClient
      .inspectS3Jar({ accountId, bucket: object.bucket, key: object.key, className: currentClass })
      .then((result) => {
        if (cancelled) return;
        if (!currentClass && result.mainClass) {
          const flag = sparkFormFlag(latestSubmit.current, "--class");
          if (flag && !flag.value)
            update([...sparkDriverPath, "sparkSubmitParameters"], flag.replace(result.mainClass));
        }
        setJarHint(
          result.classFound === false
            ? t("The configured class was not found in this JAR.")
            : !currentClass && !result.mainClass
              ? t("No usable Main-Class in the manifest. Enter the class manually.")
              : ""
        );
        setPickedJar(undefined);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const limit = "JAR exceeds the 128 MiB inspection limit.";
          setJarHint(
            error && typeof error === "object" && "message" in error && error.message === limit
              ? t(limit)
              : t("JAR inspection failed. Verify the class manually.")
          );
          setPickedJar(undefined);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [pickedJar, jarEntry, accountId, currentClass]);
  if (!job || !driver)
    return (
      <div className="space-y-2 p-3 text-sm">
        <p>{t("Open template JSON to edit this job driver or fix the JSON structure.")}</p>
        <Button size="sm" variant="outline" onClick={openJson}>
          {t("Edit in template JSON")}
        </Button>
      </div>
    );
  const string = (value: unknown) => (typeof value === "string" ? value : "");
  const expression = string(job.name);
  const date = expression.match(/-\$\{date:[^}]+\}$/)?.[0] ?? dateSuffix;
  const simple = [
    templateNameToken,
    templateNameToken + submitUserSuffix,
    templateNameToken + date,
    templateNameToken + submitUserSuffix + date
  ].includes(expression);
  const submitSuffix = expression.includes(submitUserSuffix);
  const timed = expression.includes(date);
  const now = new Date();
  const missing: string[] = [];
  let preview = "";
  let browsePath = string(driver.entryPoint);
  try {
    const variables = buildVariableMap(
      template,
      {
        account: selection.account,
        accountVariables: accountVariables.data,
        submitUser: user.data ?? "user",
        virtualClusterId: current?.id ?? "",
        customVariables: values ?? getDefaultCustomVariableValues(template),
        now
      },
      now
    );
    preview = replaceTemplateVariables(expression, variables, now, (name) => missing.push(name));
    browsePath = replaceTemplateVariables(browsePath, variables, now, () => {
      throw new Error("Unresolved path");
    });
  } catch {
    // A partially resolved URI must never point at another bucket.
  }
  const entry = string(driver.entryPoint);
  const parameters = string(driver.sparkSubmitParameters);
  const sparkEditable = driver.sparkSubmitParameters === undefined || typeof driver.sparkSubmitParameters === "string";
  const main = sparkFormFlag(parameters, "--class");
  const jar = jarMode ?? (/\.jar(?:$|[?#])/i.test(entry) || !!main?.value);
  const args = driver.entryPointArguments;
  const overrides = job.configurationOverrides;
  const groups = isTemplateObject(overrides) ? overrides.applicationConfiguration : undefined;
  const canUseDefaults =
    (overrides === undefined || isTemplateObject(overrides)) &&
    (groups === undefined ||
      (Array.isArray(groups) &&
        groups.every(
          (group) =>
            isTemplateObject(group) &&
            typeof group.classification === "string" &&
            (group.properties === undefined ||
              (isTemplateObject(group.properties) &&
                Object.values(group.properties).every((value) => typeof value === "string")))
        )));
  const defaults = canUseDefaults ? existingSparkDefaults(template.payloadTemplate) : undefined;
  const setFlag = (value: string) => applySpark(value);
  return (
    <div className="px-4 text-table [&_input]:h-8 [&_input]:text-table [&_button]:max-h-8">
      {confirmation && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirmation(undefined);
          }}
        >
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Confirm changes")}</DialogTitle>
              <DialogDescription className="whitespace-pre-wrap break-all">{confirmation.message}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmation(undefined)}>
                {t("Cancel")}
              </Button>
              <Button
                onClick={() => {
                  confirmation.apply();
                  setConfirmation(undefined);
                }}
              >
                {t("Confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      <details open={!template.id} className="border-b">
        <summary className="cursor-pointer py-2.5 font-semibold">
          {t("Job basics")}{" "}
          <span className="float-right text-xs font-normal text-muted-foreground">{string(job.releaseLabel)}</span>
        </summary>
        <div className="space-y-2 pb-3">
          <div className="space-y-2">
            <Label htmlFor="template-job-expression">{t("Job name rule")}</Label>
            <div className="flex gap-2">
              <Input
                data-emr-field="name"
                id="template-job-expression"
                className="min-w-0 font-mono text-xs"
                value={expression}
                onChange={(event) => update(["name"], event.target.value)}
              />
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="icon" className="shrink-0" aria-label={t("Preview job name")}>
                    <Eye className="size-4" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="max-w-sm space-y-1 break-all text-xs">
                  <code>{preview || "—"}</code>
                  {missing.length > 0 ? (
                    <p className="text-destructive">{t("Missing variable · {key}", { key: missing.join(", ") })}</p>
                  ) : (
                    jobNameError(preview) && <p className="text-destructive">{t(jobNameError(preview)!)}</p>
                  )}
                </PopoverContent>
              </Popover>
            </div>
            {simple ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Checkbox
                    aria-label={t("Include submit user")}
                    checked={submitSuffix}
                    onCheckedChange={(checked) =>
                      update(["name"], templateNameToken + (checked ? submitUserSuffix : "") + (timed ? date : ""))
                    }
                  />
                  {t("Include submit user")}
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    aria-label={t("Include date and time")}
                    checked={timed}
                    onCheckedChange={(checked) =>
                      update(
                        ["name"],
                        templateNameToken + (submitSuffix ? submitUserSuffix : "") + (checked ? date : "")
                      )
                    }
                  />
                  {t("Include date and time")}
                </div>
                {timed && (
                  <Select
                    value={date.slice(8, -1)}
                    onValueChange={(pattern) => {
                      setCustomDate(pattern === "custom");
                      if (pattern !== "custom")
                        update(["name"], expression.slice(0, -date.length) + "-${date:" + pattern + "}");
                    }}
                  >
                    <SelectTrigger aria-label={t("Date format")} className="h-8 w-fit text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[...new Set(["YYYYMMDD_HHmmss", "YYYYMMDD", "YYYY-MM-DD", date.slice(8, -1)])].map((item) => (
                        <SelectItem key={item} value={item}>
                          {item}
                        </SelectItem>
                      ))}
                      <SelectItem value="custom">{t("Custom date format")}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
                {timed && customDate && (
                  <Input
                    className="w-40"
                    aria-label={t("Custom date format")}
                    defaultValue={date.slice(8, -1)}
                    onChange={(event) => {
                      if (event.target.value)
                        update(["name"], expression.slice(0, -date.length) + "-${date:" + event.target.value + "}");
                    }}
                  />
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {t("Custom job name rule")}
                <Button size="sm" variant="outline" onClick={() => update(["name"], templateNameToken)}>
                  {t("Use template name")}
                </Button>
              </div>
            )}
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <Label>{t("Virtual Cluster")}</Label>
                <TemplatePreviewClusterHelp readOnly />
              </div>
              <Input
                data-emr-field="virtualClusterId"
                readOnly
                aria-label={t("Virtual Cluster")}
                value={string(job.virtualClusterId)}
                className="bg-muted font-mono text-muted-foreground"
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="flex h-7 items-center">{t("EMR release")}</Label>
              <TemplateChoice
                catalog={catalog}
                value={string(job.releaseLabel)}
                onChange={(value) => update(["releaseLabel"], value)}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="template-role">{t("Execution role")}</Label>
            <Input
              data-emr-field="executionRoleArn"
              id="template-role"
              className="font-mono text-xs"
              value={string(job.executionRoleArn)}
              onChange={(event) => update(["executionRoleArn"], event.target.value)}
            />
          </div>
        </div>
      </details>
      <section className="space-y-2 py-2">
        <div className="flex items-center gap-1">
          <h2 className="mr-auto font-semibold">{t("Entry point and arguments")}</h2>
          {["JAR", "Python"].map((kind) => (
            <Button
              key={kind}
              size="sm"
              className="h-7"
              variant={jar === (kind === "JAR") ? "secondary" : "ghost"}
              aria-pressed={jar === (kind === "JAR")}
              onClick={() => {
                if (kind === "Python" && main?.value) {
                  setConfirmation({
                    message: t("Remove the JAR main class when switching to Python?"),
                    apply: () => {
                      setFlag(main.replace(""));
                      setJarMode(false);
                    }
                  });
                  return;
                }
                setJarMode(kind === "JAR");
              }}
            >
              {kind}
            </Button>
          ))}
        </div>
        <S3FileField
          label={t("Entry point")}
          value={entry}
          browsePath={browsePath}
          onPicked={(path) => {
            if (/\.jar$/i.test(path) && currentClass !== undefined) setPickedJar({ path, className: currentClass });
          }}
          onChange={(path) => {
            setPickedJar(undefined);
            setJarHint("");
            setJarMode(undefined);
            update([...sparkDriverPath, "entryPoint"], path);
          }}
        />
        {jar &&
          (main && sparkEditable ? (
            <label className="flex items-center gap-2">
              <span className="shrink-0">{t("Main class")}</span>
              <Input
                data-emr-field="sparkSubmitParameters"
                data-emr-main-class
                className="font-mono"
                value={main.value}
                placeholder="com.example.Main"
                onChange={(event) => {
                  setPickedJar(undefined);
                  setJarHint("");
                  const value = event.target.value;
                  if (!/[\s'"\\]/.test(value) && !value.startsWith("--")) setFlag(main.replace(value));
                }}
              />
            </label>
          ) : (
            <Button variant="link" onClick={openJson}>
              {t("Edit in template JSON")}
            </Button>
          ))}
        {jar && jarHint && (
          <p role="status" className="text-xs text-amber-700">
            {jarHint}
          </p>
        )}
        {args === undefined || (Array.isArray(args) && args.every((arg) => typeof arg === "string")) ? (
          <ArgumentsEditor
            values={args ?? []}
            onChange={(next) => update([...sparkDriverPath, "entryPointArguments"], next)}
          />
        ) : (
          <Button variant="link" onClick={openJson}>
            {t("Edit entry point arguments in JSON")}
          </Button>
        )}
      </section>
      {sparkEditable && (
        <>
          <div data-emr-field="sparkSubmitParameters" tabIndex={-1} className="border-t py-2">
            <SparkParametersFields value={parameters} onChange={setFlag} onInvalid={(v) => invalid("submit", v)} />
          </div>
          <Dependencies parameters={parameters} change={setFlag} invalid={invalid} openJson={openJson} />
          {defaults && (
            <TemplateOverrides
              confirmChange={(message, apply) => setConfirmation({ message, apply })}
              overrides={isTemplateObject(overrides) ? overrides : {}}
              defaults={defaults}
              parameters={parameters}
              change={changeOverrides}
              invalid={invalid}
              patch={(patch) => applySpark(parameters, patch)}
            />
          )}
        </>
      )}
    </div>
  );
}
