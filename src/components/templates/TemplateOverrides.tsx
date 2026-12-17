import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { S3PathPickerDialog } from "@/components/s3/S3PathPicker";
import { useT } from "@/i18n";
import { parseSparkSubmitOptions } from "@/services/jobDetailDisplay";
import { sparkOptions, type SparkDefaultsPatch } from "@/services/templateSpark";
import { TemplateChoice } from "./TemplateChoices";
import { SparkParametersFields } from "./SparkParametersFields";

type Group = { classification: string; properties?: Record<string, string>; configurations?: Group[] };
type Monitoring = {
  cloudWatchMonitoringConfiguration?: { logGroupName: string; logStreamNamePrefix?: string };
  s3MonitoringConfiguration?: { logUri: string };
  persistentAppUI?: string;
  persistentAppUi?: string;
};
type Overrides = { applicationConfiguration?: Group[]; monitoringConfiguration?: Monitoring };
const zoneKey = "spark.sql.session.timeZone";
const jvm = ["spark.driver.extraJavaOptions", "spark.executor.extraJavaOptions"];

const factory = "spark.hadoop.hive.metastore.client.factory.class";
const glue = { [factory]: sparkOptions[factory].value, "spark.sql.catalogImplementation": "hive" };

function TriState({ label, value, onChange }: { label: string; value?: string; onChange: (value: string) => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>{label}</span>
      <div className="flex rounded-md bg-muted p-0.5">
        {["", "true", "false"].map((key, i) => (
          <Button
            key={key}
            size="sm"
            variant={(value ?? "") === key ? "outline" : "ghost"}
            data-emr-field={
              (value ?? "") === key || (!i && !["true", "false"].includes(value ?? "")) ? "persistentAppUI" : undefined
            }
            aria-pressed={(value ?? "") === key}
            className="h-7 px-2 text-xs"
            onClick={() => onChange(key)}
          >
            {t(["Default", "Enabled", "Explicitly disabled"][i])}
          </Button>
        ))}
      </div>
    </div>
  );
}
function MonitoringFields({ data, change }: { data: Monitoring; change: (data: Monitoring) => void }) {
  const t = useT();
  const [browse, setBrowse] = useState(false);
  const cw = data.cloudWatchMonitoringConfiguration;
  const s3 = data.s3MonitoringConfiguration;
  const ui =
    typeof data.persistentAppUI === "string"
      ? data.persistentAppUI
      : typeof data.persistentAppUi === "string"
        ? data.persistentAppUi
        : undefined;
  const summary = [cw && "CloudWatch", s3 && "S3", ui && "UI · " + ui].filter(Boolean).join(" · ");
  return (
    <details className="border-t">
      <summary className="cursor-pointer py-2.5 font-semibold">
        {t("Logs and monitoring")}{" "}
        <span className="float-right text-xs font-normal text-muted-foreground">{summary || t("Unset")}</span>
      </summary>
      <div className="space-y-2 pb-3">
        <div className="flex items-center gap-2">
          <Checkbox
            data-emr-field="monitoringConfiguration"
            aria-label="CloudWatch Logs"
            checked={!!cw}
            onCheckedChange={(enabled) =>
              change({
                ...data,
                cloudWatchMonitoringConfiguration: enabled
                  ? { logGroupName: "/emr-containers/jobs", logStreamNamePrefix: "${date:YYYYMMDD}" }
                  : undefined
              })
            }
          />
          CloudWatch Logs
        </div>
        {cw && (
          <div className="grid grid-cols-2 gap-2">
            <Input
              data-emr-field="logGroupName"
              aria-label={t("Log group")}
              placeholder={t("Log group")}
              value={cw.logGroupName ?? ""}
              onChange={(event) =>
                change({ ...data, cloudWatchMonitoringConfiguration: { ...cw, logGroupName: event.target.value } })
              }
            />
            <Input
              data-emr-field="logStreamNamePrefix"
              aria-label={t("Log stream prefix")}
              placeholder={t("Log stream prefix")}
              value={cw.logStreamNamePrefix ?? ""}
              onChange={(event) =>
                change({
                  ...data,
                  cloudWatchMonitoringConfiguration: { ...cw, logStreamNamePrefix: event.target.value || undefined }
                })
              }
            />
          </div>
        )}
        <div className="flex items-center gap-2">
          <Checkbox
            aria-label={t("S3 logs")}
            checked={!!s3}
            onCheckedChange={(enabled) =>
              change({
                ...data,
                s3MonitoringConfiguration: enabled ? { logUri: "s3://${region}-bigdata-etl-new/logs/" } : undefined
              })
            }
          />
          {t("S3 logs")}
        </div>
        {s3 && (
          <div className="flex gap-2">
            <Input
              data-emr-field="logUri"
              aria-label={t("Log directory")}
              value={s3.logUri ?? ""}
              onChange={(event) =>
                change({ ...data, s3MonitoringConfiguration: { ...s3, logUri: event.target.value } })
              }
            />
            <Button size="sm" variant="outline" onClick={() => setBrowse(true)}>
              {t("Browse S3")}
            </Button>
            {browse && (
              <S3PathPickerDialog
                open
                initialPath={typeof s3.logUri === "string" && !s3.logUri.includes("${") ? s3.logUri : ""}
                onOpenChange={setBrowse}
                onSelect={(path) => {
                  change({ ...data, s3MonitoringConfiguration: { ...s3, logUri: path } });
                  setBrowse(false);
                }}
              />
            )}
          </div>
        )}
        <TriState
          label={t("Persistent Spark UI")}
          value={ui && /^(enabled|disabled)$/i.test(ui) ? String(ui.toUpperCase() === "ENABLED") : ui}
          onChange={(v) =>
            change({
              ...data,
              persistentAppUi: undefined,
              persistentAppUI: v ? (v === "true" ? "ENABLED" : "DISABLED") : undefined
            })
          }
        />
      </div>
    </details>
  );
}
export function TemplateOverrides({
  confirmChange,
  overrides,
  defaults,
  parameters,
  change,
  patch,
  invalid
}: {
  confirmChange: (message: string, apply: () => void) => void;
  overrides: Overrides;
  defaults: Record<string, string>;
  parameters: string;
  change: (next: Overrides) => void;
  patch: (values: SparkDefaultsPatch) => void;
  invalid: (key: string, invalid: boolean) => void;
}) {
  const t = useT();
  const groups = overrides.applicationConfiguration ?? [];
  const [adding, setAdding] = useState(false);
  const [custom, setCustom] = useState(false);
  const [classification, setClassification] = useState("");
  const zone = defaults[zoneKey] ?? "";
  const submitted = new Map(parseSparkSubmitOptions(parameters).conf);
  const zoneSynced = !!zone && jvm.every((key) => defaults[key]?.split(/\s+/).includes("-Duser.timezone=" + zone));
  const enabled = Object.entries(glue).every(([key, value]) => defaults[key] === value);
  function setZone(next: string) {
    const values: SparkDefaultsPatch = { [zoneKey]: next || null };
    for (const key of jvm) {
      const before = defaults[key] ?? "";
      const without = before.replace(/(^|\s)-Duser\.timezone=\S+/g, "").trim();
      if (next) values[key] = [without, "-Duser.timezone=" + next].filter(Boolean).join(" ");
      else if (!next && zone && before.split(/\s+/).includes("-Duser.timezone=" + zone)) values[key] = without || null;
    }

    patch(values);
  }
  function setGroups(next: Group[]) {
    change({ ...overrides, applicationConfiguration: next });
  }
  const taken = (key: string) => key === "spark-defaults" || groups.some((group) => group.classification === key);
  function addGroup(key: string) {
    if (!key || taken(key)) return;
    setGroups([...groups, { classification: key, properties: {} }]);
    setAdding(false);
  }
  return (
    <>
      <details className="border-t">
        <summary className="cursor-pointer py-2.5 font-semibold">
          {t("Application configuration")}{" "}
          <span className="float-right text-xs font-normal text-muted-foreground">
            {groups.length
              ? groups
                  .map(
                    (group) =>
                      group.classification +
                      " · " +
                      Object.keys(
                        group.configurations?.find?.((item) => item?.classification === "export")?.properties ??
                          group.properties ??
                          {}
                      ).length
                  )
                  .join(" / ")
              : t("Unset")}
          </span>
        </summary>
        <div className="space-y-3 pb-3">
          <div className="flex items-center gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2 [&>span]:shrink-0">
              <span>{t("Spark session time zone")}</span>
              <TemplateChoice value={zone} onChange={(value) => setZone(value)} />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                aria-label={t("Also set Driver and Executor JVM time zones")}
                disabled={!zone}
                checked={zoneSynced}
                onCheckedChange={(checked) => {
                  if (checked && zone) setZone(zone);
                  if (!checked && zoneSynced)
                    patch(
                      Object.fromEntries(
                        jvm.map((key) => [key, defaults[key].replace(/(^|\s)-Duser\.timezone=\S+/g, "").trim() || null])
                      )
                    );
                }}
              />
              {t("Also set Driver and Executor JVM time zones")}
            </div>
          </div>
          {Object.keys(glue).some((key) => submitted.has(key)) && (
            <p className="text-xs text-amber-700">{t("Change this property in Spark submit parameters.")}</p>
          )}
          <div className="flex items-center gap-2">
            <Checkbox
              aria-label={t("Use Glue Data Catalog as Hive Metastore")}
              disabled={Object.keys(glue).some((key) => submitted.has(key))}
              checked={enabled}
              onCheckedChange={(checked) => {
                const changes = Object.entries(glue).filter(
                  ([key, v]) => defaults[key] && (!checked || defaults[key] !== v)
                );
                const apply = () =>
                  patch(checked ? glue : Object.fromEntries(Object.keys(glue).map((key) => [key, null])));
                if (!changes.length) return apply();
                confirmChange(
                  changes
                    .map(([key, v]) => key + " · " + defaults[key] + " → " + (checked ? v : t("Remove property")))
                    .join("\n"),
                  apply
                );
              }}
            />
            {t("Use Glue Data Catalog as Hive Metastore")}
          </div>
          {Object.keys(defaults)
            .filter((key) => submitted.has(key))
            .map((key) => (
              <p key={key} className="break-all text-xs text-amber-700">
                {key} · {t("An existing Spark submit parameter takes precedence.")} {submitted.get(key)}
              </p>
            ))}
          <SparkParametersFields
            existing={defaults}
            value=""
            onInvalid={(v) => invalid("defaults", v)}
            onChange={(_, next) => {
              const deleted = Object.keys(defaults)
                .filter((key) => !Object.hasOwn(next, key))
                .map((key) => [key, null]);
              patch(
                Object.fromEntries([...deleted, ...Object.entries(next).filter(([key, v]) => defaults[key] !== v)])
              );
            }}
          />
          {groups.map((group, index) => {
            if (group.classification === "spark-defaults") return null;
            const occurrence = groups
              .slice(0, index)
              .filter((item) => item.classification === group.classification).length;
            const groupKey = `group:${group.classification}:${occurrence}`;
            const children = Array.isArray(group.configurations) ? group.configurations : [];
            const exportIndex = children.findIndex((item) => item?.classification === "export");
            const env =
              group.classification === "spark-env" && (exportIndex >= 0 || !Object.keys(group.properties ?? {}).length);
            const properties = env ? children[exportIndex]?.properties : group.properties;
            const remove = () => {
              invalid(groupKey, false);
              setGroups(groups.filter((_, i) => i !== index));
            };
            return (
              <div key={groupKey} className="border-t pt-2">
                <SparkParametersFields
                  label={group.classification}
                  value=""
                  existing={properties ?? {}}
                  onInvalid={(v) => invalid(groupKey, v)}
                  onRemove={() => {
                    if (
                      Object.keys(group.properties ?? {}).length ||
                      children.some((item) => Object.keys(item.properties ?? {}).length || item.configurations?.length)
                    )
                      confirmChange(t("Remove configuration group?") + " " + group.classification, remove);
                    else remove();
                  }}
                  onChange={(_, next) => {
                    const edited = { ...group };
                    if (env) {
                      const configurations = [...children];
                      if (exportIndex >= 0)
                        configurations[exportIndex] = { ...children[exportIndex], properties: next };
                      else configurations.push({ classification: "export", properties: next });
                      edited.configurations = configurations;
                    } else edited.properties = next;
                    setGroups(groups.map((item, i) => (i === index ? edited : item)));
                  }}
                />
              </div>
            );
          })}
          <Popover
            open={adding}
            onOpenChange={(open) => {
              setAdding(open);
              setCustom(false);
              setClassification("");
            }}
          >
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline">
                <Plus className="size-4" />
                {t("Add group")}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 space-y-1 p-1">
              {["spark-env", "spark-hive-site", "emr-containers-defaults"].map((key) => (
                <Button
                  key={key}
                  disabled={taken(key)}
                  className="w-full justify-start font-mono text-xs"
                  variant="ghost"
                  size="sm"
                  onClick={() => addGroup(key)}
                >
                  {key}
                </Button>
              ))}
              {!custom ? (
                <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setCustom(true)}>
                  {t("Custom group")}
                </Button>
              ) : (
                <div className="flex gap-1 p-1">
                  <Input
                    autoFocus
                    aria-label={t("Classification")}
                    placeholder="classification"
                    value={classification}
                    onChange={(event) => setClassification(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) addGroup(classification.trim());
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!classification.trim() || taken(classification.trim())}
                    onClick={() => addGroup(classification.trim())}
                  >
                    {t("Confirm")}
                  </Button>
                </div>
              )}
            </PopoverContent>
          </Popover>
        </div>
      </details>
      <MonitoringFields
        data={overrides.monitoringConfiguration ?? {}}
        change={(data) =>
          change({
            ...overrides,
            monitoringConfiguration: Object.values(data).some((value) => value !== undefined) ? data : undefined
          })
        }
      />
    </>
  );
}
