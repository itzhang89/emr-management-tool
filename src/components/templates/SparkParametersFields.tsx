import { ParameterEditorBody, parameterTextClass } from "./ParameterEditorBody";
import { useId, useState } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { SPARK_RESOURCE_FLAGS } from "@/services/resourceOverride";
import { joinSparkRows, sparkOptions, sparkRowError, sparkRows, type SparkRow } from "@/services/templateSpark";

type Row = SparkRow & { id: string };
type Options = typeof sparkOptions;
const groupOptions: Record<string, Options> = {
  "spark-env": {
    PYSPARK_PYTHON: { value: "/usr/bin/python3" },
    PYSPARK_DRIVER_PYTHON: { value: "/usr/bin/python3" },
    JAVA_HOME: { value: "", placeholder: "/usr/lib/jvm/..." },
    SPARK_LOCAL_DIRS: { value: "/tmp" }
  },
  "spark-hive-site": {
    "hive.metastore.client.factory.class": {
      value: "com.amazonaws.glue.catalog.metastore.AWSGlueDataCatalogHiveClientFactory"
    },
    "hive.metastore.uris": { value: "", placeholder: "thrift://host:9083" },
    "hive.exec.dynamic.partition": { value: "true", choices: ["true", "false"] },
    "hive.exec.dynamic.partition.mode": { value: "strict", choices: ["strict", "nonstrict"] },
    "hive.metastore.warehouse.dir": { value: "", placeholder: "s3://bucket/warehouse/" }
  },
  "emr-containers-defaults": {
    "job-start-timeout": { value: "900" },
    "executor.logging": { value: "ENABLED", choices: ["ENABLED", "DISABLED"] },
    "logging.request.cores": { value: "0.5" },
    "logging.request.memory": { value: "200Mi" },
    "logging.image": { value: "", placeholder: "registry/repository:tag" }
  }
};
const blank = (row: SparkRow) => !row.locked && !row.key.trim() && !row.value.trim();
const newRow = (row: SparkRow): Row => ({ ...row, id: crypto.randomUUID() });
const canonicalKey = (key: string) => (Object.hasOwn(SPARK_RESOURCE_FLAGS, key) ? SPARK_RESOURCE_FLAGS[key] : key);
const optionFor = (options: Options, key: string) => (Object.hasOwn(options, key) ? options[key] : undefined);

function propertyLine(raw: string): Row {
  const split = raw.indexOf("=");
  return newRow({
    raw,
    key: (split < 0 ? raw : raw.slice(0, split)).trim(),
    value: split < 0 ? "" : raw.slice(split + 1)
  });
}

function SparkValue({
  label,
  row,
  onChange,
  options
}: {
  options: Options;
  label: string;
  row: Row;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const option = optionFor(options, row.key);
  const choices = option?.choices;
  const [custom, setCustom] = useState(false);
  const [open, setOpen] = useState(false);
  const freeText = custom || !choices?.includes(row.value);
  const placeholder =
    option?.placeholder || (choices ? t("Custom value") + " · ${variable}" : option?.value || t("Value or variable"));
  const input = (
    <Input
      aria-label={label}
      title={row.value || placeholder}
      className="h-[34px] min-w-0 font-mono text-xs"
      value={row.value}
      autoFocus={custom}
      onFocus={(event) => {
        if (custom) event.currentTarget.select();
      }}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
  if (!choices) return input;
  const customize = () => {
    setOpen(false);
    setCustom(true);
  };
  return (
    <div className="flex min-w-0 items-center gap-1">
      {freeText && input}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-label={freeText ? t("Choose a value") : label}
            className={
              freeText ? "size-8 shrink-0 px-2" : "h-[34px] w-full justify-between font-mono text-xs font-normal"
            }
            onDoubleClick={customize}
            onKeyDown={(event) => {
              if (event.key === "F2") customize();
            }}
          >
            {!freeText && row.value}
            <ChevronDown className="size-3.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-48 p-0"
          onCloseAutoFocus={(event) => {
            if (custom) event.preventDefault();
          }}
        >
          <Command tabIndex={0}>
            <CommandList>
              <CommandGroup>
                {choices.map((choice) => (
                  <CommandItem
                    key={choice}
                    onSelect={() => {
                      onChange(choice);
                      setOpen(false);
                      setCustom(false);
                    }}
                  >
                    {choice}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function ParameterList({
  rows,
  update,
  defaults,
  options,
  errors,
  focusId,
  label
}: {
  rows?: Row[];
  update: (rows: Row[]) => void;
  defaults: boolean;
  options: Options;
  errors: (string | undefined)[];
  focusId?: string;
  label: string;
}) {
  const t = useT();
  const [picker, setPicker] = useState<string>();
  if (!rows)
    return <p className="text-table text-muted-foreground">{t("Edit these complex parameters directly in JSON.")}</p>;
  if (!rows.length)
    return (
      <p className="py-1 text-center text-table text-muted-foreground">
        {t("No parameters yet. Use Shift + + to add one.")}
      </p>
    );
  return rows.map((row, index) => {
    if (row.locked)
      return (
        <pre key={row.id} className="rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all">
          {row.raw}
        </pre>
      );
    const edit = (key: string, value: string) =>
      update(rows.map((item) => (item === row ? { id: row.id, key, value } : item)));
    const changeKey = (key: string) => {
      if (key !== row.key) edit(key, optionFor(options, key)?.value ?? "");
    };
    return (
      <div key={row.id} data-spark-key={row.key}>
        <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto] gap-2">
          <div className="flex items-center rounded-md border">
            <Input
              className="h-8 min-w-0 border-0 font-mono text-xs shadow-none"
              autoFocus={row.id === focusId}
              value={row.key}
              title={row.key}
              aria-label={label + t("Spark key {index}", { index: index + 1 })}
              placeholder="spark.executor.memory"
              onChange={(event) => changeKey(event.target.value)}
            />
            <Popover open={picker === row.id} onOpenChange={(open) => setPicker(open ? row.id : undefined)}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 [&_svg]:size-4"
                  aria-label={t("Common parameters")}
                >
                  <ChevronDown />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[28rem] p-0">
                <Command>
                  <CommandInput placeholder={t("Common parameters")} />
                  <CommandList>
                    <CommandGroup>
                      {Object.keys(options)
                        .filter((key) => (defaults ? !key.startsWith("--") : !dedicated.has(key)))
                        .map((key) => (
                          <CommandItem
                            key={key}
                            className="break-all font-mono text-xs"
                            onSelect={() => {
                              changeKey(key);
                              setPicker(undefined);
                            }}
                          >
                            {key}
                          </CommandItem>
                        ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
          <SparkValue
            options={options}
            key={row.key}
            label={label + t("Spark value {index}", { index: index + 1 })}
            row={row}
            onChange={(value) => edit(row.key, value)}
          />
          <Button
            size="icon"
            className="size-8 [&_svg]:size-4"
            variant="ghost"
            aria-label={t("Remove parameter {index}", { index: index + 1 })}
            onClick={() => update(rows.filter((item) => item !== row))}
          >
            <Trash2 />
          </Button>
        </div>
        {errors[index] && <p className="mt-1 text-xs text-destructive">{errors[index]}</p>}
      </div>
    );
  });
}

const dedicated = new Set(["--class", "--files", "--jars", "--py-files", "--packages"]);
type Props = {
  value: string;
  existing?: Record<string, string>;
  label?: string;
  onRemove?: () => void;
  onChange: (value: string, properties: Record<string, string>) => void;
  onInvalid: (invalid: boolean) => void;
};
export function SparkParametersFields({ value, existing, label, onChange, onInvalid, onRemove }: Props) {
  const t = useT();
  const defaults = !!existing;
  const options = label ? (Object.hasOwn(groupOptions, label) ? groupOptions[label] : {}) : sparkOptions;
  const title = label ?? (defaults ? "spark-defaults" : t("Spark submit parameters"));
  const source = existing ? JSON.stringify(existing) : value;
  const parsed = existing
    ? Object.entries(existing).map(([key, value]) => ({ key, value }))
    : sparkRows(value)?.filter((row) => !dedicated.has(row.key));
  const groupId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [raw, setRaw] = useState(false);
  const [focusId, focus] = useState<string>();
  const [draft, setDraft] = useState(() => ({
    source,
    rows: label && parsed?.length === 0 ? [propertyLine("")] : parsed?.map(newRow)
  }));
  const rows = draft.rows;

  const validate = (list: Row[]) =>
    list.map((row, index) => {
      if (defaults && row.raw?.trim() && (!row.raw.includes("=") || !row.key)) return t("Expected key=value.");
      if (blank(row)) return;
      if (!defaults && dedicated.has(row.key)) return t("Edit this option under entry point or dependencies.");
      if (row.key && list.some((other, i) => i < index && canonicalKey(other.key) === canonicalKey(row.key)))
        return t("Duplicate key · {key}", { key: row.key });
      return sparkRowError(row, defaults);
    });
  const errors = validate(rows ?? []);
  const heading = (
    <>
      {title} <span className="font-normal text-muted-foreground">{rows?.filter((row) => !blank(row)).length}</span>
    </>
  );
  // Preserve unfinished rows while a separate control edits the same Spark string.
  if (source !== draft.source && !errors.some(Boolean)) {
    setDraft({ source, rows: parsed?.map(newRow) });
  }
  function update(next: Row[]) {
    const invalid = validate(next).some(Boolean);
    onInvalid(invalid);
    if (invalid) {
      setDraft({ source, rows: next });
      return;
    }
    const filled = next.filter((row) => !blank(row));
    if (filled.length === 0 && !Object.keys(existing ?? {}).length && !rows?.some((row) => !blank(row))) {
      setDraft({ source, rows: next });
      return;
    }
    const properties = Object.fromEntries(filled.map((item) => [item.key, item.value]));
    if (existing) {
      setDraft({ source: JSON.stringify(properties), rows: next });
      onChange(value, properties);
    } else {
      const remaining = [...filled];
      const merged = (sparkRows(value) ?? []).flatMap((row) =>
        dedicated.has(row.key) ? [row] : remaining.splice(0, 1)
      );
      const text = joinSparkRows([...merged, ...remaining]);
      setDraft({ source: text, rows: next });
      onChange(text, {});
    }
  }
  const modeLabel = t(raw ? "Table view" : defaults ? "Batch edit" : "Raw text");
  const multiline = defaults && rows?.some((row) => /[\r\n=]/.test(row.key) || /[\r\n]/.test(row.value));
  function add() {
    if (!rows) return;
    const row = newRow({ key: "", value: "" });
    focus(row.id);
    setDraft({ source, rows: [...rows, row] });
  }
  return (
    <section
      data-spark-group={defaults ? title : "sparkSubmitParameters"}
      className="space-y-1.5"
      onKeyDown={(event) => {
        if (
          !collapsed &&
          !raw &&
          !event.defaultPrevented &&
          !isImeComposing(event) &&
          event.shiftKey &&
          event.key === "+" &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey
        ) {
          event.preventDefault();
          if (!event.repeat) add();
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-table font-semibold">
          {defaults ? (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 px-1 text-table font-semibold"
              aria-expanded={!collapsed}
              aria-controls={groupId}
              onClick={() => setCollapsed(!collapsed)}
            >
              <ChevronDown className={collapsed ? "size-4 -rotate-90" : "size-4"} />
              {heading}
            </Button>
          ) : (
            heading
          )}
        </h3>
        {onRemove && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground"
            aria-label={t("Remove group") + " · " + title}
            title={t("Remove group")}
            onClick={onRemove}
          >
            <Trash2 className="size-3.5" />
          </Button>
        )}
        <span className="mr-auto" />
        {collapsed && errors.some(Boolean) && (
          <span className="text-xs text-destructive">
            {t("Errors")} · {errors.filter(Boolean).length}
          </span>
        )}
        {!collapsed && (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="w-24"
              aria-label={defaults ? title + " · " + modeLabel : modeLabel}
              disabled={errors.some(Boolean) || !rows || (!raw && multiline)}
              title={multiline ? t("Edit these complex parameters directly in JSON.") : undefined}
              onClick={() => {
                if (raw && defaults && rows) {
                  setDraft({
                    source,
                    rows: rows.map(({ id, key, value }) => ({ id, key, value }))
                  });
                }
                focus(undefined);
                setRaw(!raw);
              }}
            >
              {modeLabel}
            </Button>
            {rows && (
              <Button
                size="sm"
                variant="outline"
                className={raw ? "invisible" : undefined}
                aria-hidden={raw}
                disabled={raw}
                title="Shift + +"
                aria-label={defaults ? title + " · " + t("Add parameter") : t("Add parameter")}
                onClick={add}
              >
                <Plus className="size-4" />
                {t("Add parameter")}
              </Button>
            )}
          </>
        )}
      </div>
      <div id={groupId} hidden={collapsed} className="space-y-1.5">
        <ParameterEditorBody textMode={raw || !rows} count={rows?.length ?? 3} maxRows={defaults ? 10 : undefined}>
          {defaults && raw && rows ? (
            <>
              <Textarea
                aria-label={title + " · " + t("Batch edit")}
                aria-invalid={errors.some(Boolean)}
                spellCheck={false}
                placeholder={t("One key=value per line. Blank lines are ignored.")}
                title={t("One key=value per line. Blank lines are ignored.")}
                className={parameterTextClass}
                value={rows.map((row) => row.raw ?? (blank(row) ? "" : row.key + "=" + row.value)).join("\n")}
                onChange={(event) => update(event.target.value.split("\n").map(propertyLine))}
              />
              {rows.length > 1 && (
                <p className="text-xs text-muted-foreground">{t("One key=value per line. Blank lines are ignored.")}</p>
              )}
            </>
          ) : raw || !rows ? (
            <Textarea
              aria-label="sparkSubmitParameters"
              className={parameterTextClass}
              value={value}
              onChange={(event) => onChange(event.target.value, {})}
            />
          ) : (
            <ParameterList
              label={defaults ? title + " · " : ""}
              rows={rows}
              update={update}
              options={options}
              defaults={defaults}
              errors={errors}
              focusId={focusId}
            />
          )}
        </ParameterEditorBody>
        {defaults &&
          raw &&
          errors.map(
            (reason, i) =>
              reason && (
                <p key={i} className="text-xs text-destructive">
                  {t("Line {line}: {reason}", { line: i + 1, reason })}
                </p>
              )
          )}
        {errors.some(Boolean) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setDraft({ source, rows: parsed?.map(newRow) });
              onInvalid(false);
            }}
          >
            {t("Reset Spark changes")}
          </Button>
        )}
      </div>
    </section>
  );
}
