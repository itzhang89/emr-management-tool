import { useState } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KeyboardShortcutKey } from "@/components/help/KeyboardShortcutKey";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";
import { isImeComposing } from "@/lib/keyboardShortcut";
import { SPARK_RESOURCE_FLAGS } from "@/services/resourceOverride";
import {
  joinSparkRows,
  sparkKeys,
  sparkOptions,
  sparkRowError,
  sparkRows,
  type SparkDefaultsPatch,
  type SparkRow
} from "@/services/templateSpark";

type Row = SparkRow & { id: string; suggested: boolean };
type Tab = "submit" | "defaults";
const newRow = (row: SparkRow): Row => ({ ...row, id: crypto.randomUUID(), suggested: false });
const canonicalKey = (key: string) => (Object.hasOwn(SPARK_RESOURCE_FLAGS, key) ? SPARK_RESOURCE_FLAGS[key] : key);
const optionFor = (key: string) => (Object.hasOwn(sparkOptions, key) ? sparkOptions[key] : undefined);

function SparkValue({ label, row, onChange }: { label: string; row: Row; onChange: (value: string) => void }) {
  const t = useT();
  const option = optionFor(row.key);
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
            className={freeText ? "size-8 shrink-0 px-2" : "h-[34px] w-full justify-between font-mono text-xs font-normal"}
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
  errors,
  focusId
}: {
  rows?: Row[];
  update: (rows: Row[]) => void;
  defaults: boolean;
  errors: (string | undefined)[];
  focusId?: string;
}) {
  const t = useT();
  const [picker, setPicker] = useState<string>();
  if (!rows)
    return <p className="text-table text-muted-foreground">{t("Edit these complex parameters directly in JSON.")}</p>;
  if (!rows.length)
    return (
      <p className="py-10 text-center text-table text-muted-foreground">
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
    const edit = (key: string, value: string, suggested = false) =>
      update(rows.map((item) => (item === row ? { id: row.id, key, value, suggested } : item)));
    const changeKey = (key: string) => {
      const option = optionFor(key);
      if (
        !row.value ||
        row.suggested ||
        (option?.choices && !option.choices.includes(row.value) && !row.value.includes("${"))
      )
        edit(key, option?.value ?? "", true);
      else edit(key, row.value);
    };
    return (
      <div key={row.id}>
        <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto] gap-2">
          <div className="flex items-center rounded-md border">
            <Input
              className="h-8 min-w-0 border-0 font-mono text-xs shadow-none"
              autoFocus={row.id === focusId}
              value={row.key}
              title={row.key}
              aria-label={t("Spark key {index}", { index: index + 1 })}
              placeholder="spark.executor.memory"
              onChange={(event) => changeKey(event.target.value)}
            />
            <Popover open={picker === row.id} onOpenChange={(open) => setPicker(open ? row.id : undefined)}>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" className="size-8 [&_svg]:size-4" aria-label={t("Common parameters")}>
                  <ChevronDown />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[28rem] p-0">
                <Command>
                  <CommandInput placeholder={t("Common parameters")} />
                  <CommandList>
                    <CommandGroup>
                      {sparkKeys
                        .filter((key) => !defaults || !key.startsWith("--"))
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
            key={row.key}
            label={t("Spark value {index}", { index: index + 1 })}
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

export function SparkParametersDialog({
  value,
  existing,
  apply,
  close
}: {
  value: string;
  existing?: Record<string, string>;
  apply: (value: string, defaults: SparkDefaultsPatch) => void;
  close: () => void;
}) {
  const t = useT();
  const [tab, setTab] = useState<Tab>("submit");
  const [confirm, setConfirm] = useState(false);
  const [initial] = useState(() => ({
    submit: sparkRows(value)?.map(newRow),
    defaults: existing && Object.entries(existing).map(([key, value]) => newRow({ key, value }))
  }));
  const [lists, setLists] = useState(initial);
  const [focusId, setFocusId] = useState<string>();
  const tabs = ["submit", "defaults"] as const;
  const labels = { submit: "sparkSubmitParameters", defaults: "spark-defaults" };
  function validate(tab: Tab) {
    const rows = lists[tab] ?? [];
    const keys = rows.map((row) => canonicalKey(row.key));
    return rows.map((row, index) => {
      if (row.key && keys.indexOf(keys[index]) !== index) return t("Duplicate key · {key}", { key: row.key });
      if (tab === "defaults" && initial.defaults?.includes(row)) return;
      return sparkRowError(row, tab === "defaults");
    });
  }
  const errors = { submit: validate("submit"), defaults: validate("defaults") };
  // Only send edits. A removed or renamed property must not reappear on merge.
  const properties = new Map(lists.defaults?.map((row) => [row.key, row.value]));
  const defaults: SparkDefaultsPatch = Object.fromEntries([
    ...Object.keys(existing ?? {})
      .filter((key) => !properties.has(key))
      .map((key) => [key, null]),
    ...Array.from(properties).filter(([key, next]) => !existing || !Object.hasOwn(existing, key) || existing[key] !== next)
  ]);
  const replacements = Object.keys(defaults).filter((key) => existing && Object.hasOwn(existing, key));
  const submit = () => {
    if (replacements.length && !confirm) {
      setConfirm(true);
      return;
    }
    apply(lists.submit && lists.submit !== initial.submit ? joinSparkRows(lists.submit) : value, defaults);
  };
  const add = () => {
    const rows = lists[tab];
    if (!rows) return;
    const row = newRow({ key: "", value: "" });
    setFocusId(row.id);
    setLists({ ...lists, [tab]: [...rows, row] });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="h-[min(600px,85vh)] max-w-3xl grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3"
        onKeyDownCapture={(event) => {
          if (
            confirm ||
            event.defaultPrevented ||
            isImeComposing(event) ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            !event.currentTarget.contains(event.target as Node) ||
            event.currentTarget.querySelector('[aria-expanded="true"]')
          )
            return;
          if (event.key === "Tab" && existing) {
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            const next = tab === "submit" ? "defaults" : "submit";
            setTab(next);
            event.currentTarget.querySelector<HTMLButtonElement>('[data-spark-tab="' + next + '"]')?.focus();
          } else if (
            event.shiftKey &&
            (event.key === "+" || event.code === "Equal" || event.code === "NumpadAdd") &&
            lists[tab]
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) add();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("Spark parameters")}</DialogTitle>
          <DialogDescription>
            {t("Enter Spark keys without --conf. Complex options stay in the original JSON.")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-2">
          <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
            <TabsList className="h-9">
              {tabs.map((id) => (
                <TabsTrigger
                  key={id}
                  data-spark-tab={id}
                  className="h-7 gap-2 text-table"
                  value={id}
                  disabled={id === "defaults" && !existing}
                >
                  {labels[id]}
                  {errors[id].some(Boolean) && (
                    <span className="text-destructive" aria-hidden>
                      !
                    </span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button size="sm" variant="outline" disabled={!lists[tab]} onClick={add}>
            <Plus className="size-4" />
            {t("Add parameter")}
          </Button>
        </div>
        {tabs.map((id) => (
          <div key={id} hidden={tab !== id} className="workspace-scroll min-h-0 space-y-2 overflow-y-auto p-1">
            <ParameterList
              rows={lists[id]}
              defaults={id === "defaults"}
              focusId={focusId}
              errors={errors[id]}
              update={(rows) => setLists({ ...lists, [id]: rows })}
            />
          </div>
        ))}
        <DialogFooter className="items-center border-t pt-3">
          <div className="mr-auto text-xs leading-5 text-muted-foreground">
            <div className="mb-1 flex items-center gap-1.5">
              <KeyboardShortcutKey>Tab</KeyboardShortcutKey>
              {t("Switch tabs")}
              <KeyboardShortcutKey className="ml-3">Shift</KeyboardShortcutKey>
              <KeyboardShortcutKey>+</KeyboardShortcutKey>
              {t("Add parameter")}
            </div>
            <p>{t("Click to choose a value. Double-click or press F2 to enter a custom value or variable.")}</p>
          </div>
          <Button variant="ghost" onClick={close}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={tabs.some((id) => errors[id].some(Boolean)) || (!lists.submit && !Object.keys(defaults).length)}
            onClick={submit}
          >
            {t("Apply")}
          </Button>
        </DialogFooter>
        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{t("Replace existing Spark properties?")}</DialogTitle>
              <DialogDescription>{t("Only the following existing values will change.")}</DialogDescription>
            </DialogHeader>
            <div className="workspace-scroll max-h-60 space-y-2 overflow-auto break-all font-mono text-xs">
              {replacements.map((key) => (
                <p key={key}>
                  {key}
                  <br />
                  {existing?.[key]} → {defaults[key] ?? t("Remove property")}
                </p>
              ))}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(false)}>
                {t("Cancel")}
              </Button>
              <Button onClick={submit}>{t("Replace")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
