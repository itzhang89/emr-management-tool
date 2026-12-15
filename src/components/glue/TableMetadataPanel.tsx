import { MetadataSections, MetadataSearch } from "@/components/catalog/MetadataSections";
import { ExternalLink, Copy, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cloneGlueTableDetail } from "@/hooks/useGlue";
import { useT } from "@/i18n";
import { columnTypeOptions } from "@/services/glueColumnTypes";
import { buildCreateTableDdl } from "@/services/glueTableDdl";
import { isSystemTableParameterKey, partitionTableParameters } from "@/services/glueTableParameters";
import { formatAppError } from "@/services/appErrorMessage";
import type { GlueColumn, GlueTableDetail } from "@/types/domain";
import { cn } from "@/lib/utils";

export function TableMetadataPanel({
  onOpenS3,
  table,
  loading,
  error,
  editMode,
  onEditModeChange,
  onSave,
  saving
}: {
  onOpenS3?: (uri: string) => void;
  table?: GlueTableDetail;
  loading: boolean;
  error?: unknown;
  editMode: boolean;
  onEditModeChange: (editMode: boolean) => void;
  onSave: (table: GlueTableDetail) => void;
  saving: boolean;
}) {
  const t = useT();
  const [draft, setDraft] = useState<GlueTableDetail | undefined>();
  const [descriptionEditing, setDescriptionEditing] = useState(false);

  useEffect(() => {
    setDraft(table ? cloneGlueTableDetail(table) : undefined);
    setDescriptionEditing(false);
  }, [table]);

  useEffect(() => {
    if (!editMode) setDescriptionEditing(false);
  }, [editMode]);

  if (loading) {
    return <p className="text-sm text-muted-foreground">{t("Loading table metadata...")}</p>;
  }

  if (error) {
    return <p className="text-sm text-destructive">Failed to load table metadata.</p>;
  }

  if (!table || !draft) {
    return <p className="text-sm text-muted-foreground">{t("Select a table to view metadata.")}</p>;
  }

  const exitEditMode = () => {
    setDraft(cloneGlueTableDetail(table));
    setDescriptionEditing(false);
    onEditModeChange(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="break-all font-mono text-[13px] font-semibold">
            {table.databaseName}.{table.name}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t("Read-only by default. Enable edit mode to update Glue metadata.")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 [&_button]:h-8 [&_button]:text-xs [&_svg]:size-3.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!table.columns.length}
            onClick={async () => {
              try {
                await navigator.clipboard?.writeText(buildCreateTableDdl(table));
                toast.success(t("CREATE TABLE DDL copied."));
              } catch (error) {
                toast.error(formatAppError(error, "Failed to copy DDL."));
              }
            }}
          >
            <Copy data-icon="inline-start" />
            {t("Copy DDL")}
          </Button>
          {editMode ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={exitEditMode}>
                <X data-icon="inline-start" />
                {t("Cancel")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setDescriptionEditing(false);
                  onSave(draft);
                }}
              >
                <Save data-icon="inline-start" />
                {t("Save")}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => onEditModeChange(true)}>
              <Pencil data-icon="inline-start" />
              {t("Edit metadata")}
            </Button>
          )}
        </div>
      </div>
      <MetadataSections
        key={table.databaseName + "." + table.name}
        sections={[
          {
            label: t("Overview"),
            body: (
              <>
                {" "}
                <MetadataField
                  label={t("Description")}
                  readOnly={!editMode || !descriptionEditing}
                  hint={editMode && !descriptionEditing ? t("Double-click to edit") : undefined}
                >
                  {editMode && descriptionEditing ? (
                    <Textarea
                      value={draft.description ?? ""}
                      onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                      rows={2}
                      autoFocus
                    />
                  ) : (
                    <p
                      className={cn("text-sm", editMode && "cursor-text rounded-md px-1 py-0.5 hover:bg-muted/60")}
                      title={editMode ? t("Double-click to edit description") : undefined}
                      onDoubleClick={() => {
                        if (editMode) setDescriptionEditing(true);
                      }}
                    >
                      {(editMode ? draft.description : table.description) || "—"}
                    </p>
                  )}
                </MetadataField>
                <div className="grid gap-3 grid-cols-2 break-words">
                  <MetadataField label={t("Owner")} readOnly={!editMode}>
                    {editMode ? (
                      <Input
                        value={draft.owner ?? ""}
                        onChange={(event) => setDraft({ ...draft, owner: event.target.value })}
                      />
                    ) : (
                      <p className="text-sm">{table.owner || "—"}</p>
                    )}
                  </MetadataField>
                  <MetadataField label={t("Table type")} readOnly>
                    <p className="text-sm">{table.tableType || "—"}</p>
                  </MetadataField>
                </div>
                <MetadataField label={t("Location")} readOnly={!editMode}>
                  {editMode ? (
                    <Input
                      value={draft.location ?? ""}
                      onChange={(event) => setDraft({ ...draft, location: event.target.value })}
                    />
                  ) : (
                    <div className="flex items-center gap-1 rounded-lg border bg-muted/40 px-3 py-1.5">
                      <span title={table.location} className="flex min-w-0 flex-1 font-mono text-xs">
                        <span className="truncate text-muted-foreground">
                          {table.location?.replace(/[^/]+\/?$/, "")}
                        </span>
                        <span className="max-w-[65%] truncate">
                          {table.location?.match(/[^/]+\/?$/)?.[0] || "—"}
                        </span>
                      </span>
                      {table.location && (
                        <Button
                          size="icon"
                          className="size-7"
                          variant="ghost"
                          title={t("Copy path")}
                          aria-label={t("Copy path")}
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(table.location!);
                              toast.success(t("Copied"));
                            } catch {
                              toast.error(t("Copy failed"));
                            }
                          }}
                        >
                          <Copy className="size-3.5" />
                        </Button>
                      )}
                      {onOpenS3 && table.location?.startsWith("s3://") && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => onOpenS3(table.location!)}
                        >
                          <ExternalLink className="size-3.5" />
                          {t("Open in S3 Browser")}
                        </Button>
                      )}
                    </div>
                  )}
                </MetadataField>
                <MetadataField label={t("Storage formats")} readOnly>
                  <p className="break-all font-mono text-xs text-muted-foreground">
                    input: {table.inputFormat || "—"} · output: {table.outputFormat || "—"} · serde:{" "}
                    {table.serdeLibrary || "—"}
                  </p>
                </MetadataField>
              </>
            )
          },
          {
            label: t("Columns"),
            body: (
              <>
                {" "}
                <ColumnSection
                  title={t("Columns")}
                  removeKind={t("column")}
                  columns={editMode ? draft.columns : table.columns}
                  editMode={editMode}
                  addLabel={t("Add column")}
                  onChange={(columns) => setDraft({ ...draft, columns })}
                />
              </>
            )
          },
          {
            label: t("Partition keys"),
            body: (
              <>
                {" "}
                <ColumnSection
                  title={t("Partition keys")}
                  removeKind={t("partition key")}
                  columns={editMode ? draft.partitionKeys : table.partitionKeys}
                  editMode={editMode}
                  addLabel={t("Add partition key")}
                  onChange={(partitionKeys) => setDraft({ ...draft, partitionKeys })}
                />
              </>
            )
          },
          {
            label: t("Parameters"),
            body: (
              <>
                {" "}
                <KeyValueSection
                  title={t("Parameters")}
                  values={editMode ? draft.parameters : table.parameters}
                  editMode={editMode}
                  onChange={(parameters) => setDraft({ ...draft, parameters })}
                />
              </>
            )
          },
          ...(!table.columns.length
            ? []
            : [
                {
                  label: t("DDL"),
                  body: (
                    <>
                      <pre className="workspace-scroll overflow-auto rounded-lg bg-muted/40 p-3 font-mono text-xs leading-relaxed">
                        {buildCreateTableDdl(table)}
                      </pre>
                    </>
                  )
                }
              ])
        ]}
      />{" "}
    </div>
  );
}

function MetadataField({
  label,
  readOnly,
  hint,
  children
}: {
  label: string;
  readOnly?: boolean;
  hint?: string;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">
        {label}
        {readOnly ? t(" (read-only)") : ""}
        {hint ? <span className="ml-1 font-normal text-muted-foreground/80">· {hint}</span> : null}
      </Label>
      {children}
    </div>
  );
}

function emptyColumn(): GlueColumn {
  return { name: "", type: "string", comment: "" };
}

function ColumnTypeSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  const options = columnTypeOptions(value);
  return (
    <Select value={value || "string"} onValueChange={onChange}>
      <SelectTrigger className="h-9 min-w-[9rem]">
        <SelectValue placeholder={t("Type")} />
      </SelectTrigger>
      <SelectContent>
        {options.map((type) => (
          <SelectItem key={type} value={type}>
            {type}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ColumnSection({
  title,
  removeKind,
  columns,
  editMode,
  addLabel,
  onChange
}: {
  title: string;
  /** The noun used in a row's remove button label, e.g. "column". */
  removeKind: string;
  columns: GlueTableDetail["columns"];
  editMode: boolean;
  addLabel: string;
  onChange: (columns: GlueTableDetail["columns"]) => void;
}) {
  const t = useT();
  const [search, setSearch] = useState("");
  const shown = editMode
    ? columns
    : columns.filter((col) => col.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-2">
      {!editMode && <MetadataSearch value={search} onChange={setSearch} />}
      <Label className="text-xs text-muted-foreground">{title}</Label>
      <div className="workspace-scroll overflow-auto rounded-md border">
        <table className="min-w-full text-[13px]">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5">{t("Name")}</th>
              <th className="px-3 py-1.5">{t("Type")}</th>
              <th className="px-3 py-1.5">{t("Comment")}</th>
              {editMode ? <th className="w-12 px-3 py-1.5" /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={editMode ? 4 : 3} className="px-3 py-1.5 text-muted-foreground">
                  {t("No columns.")}
                </td>
              </tr>
            ) : (
              shown.map((column, index) => (
                <tr key={`column-${index}`} className="border-t">
                  <td className="px-3 py-1.5 font-mono text-xs">
                    {editMode ? (
                      <Input
                        value={column.name}
                        onChange={(event) => {
                          const next = [...columns];
                          next[index] = { ...column, name: event.target.value };
                          onChange(next);
                        }}
                      />
                    ) : (
                      column.name
                    )}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-xs">
                    {editMode ? (
                      <ColumnTypeSelect
                        value={column.type}
                        onChange={(type) => {
                          const next = [...columns];
                          next[index] = { ...column, type };
                          onChange(next);
                        }}
                      />
                    ) : (
                      column.type
                    )}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-xs">
                    {editMode ? (
                      <Input
                        value={column.comment ?? ""}
                        onChange={(event) => {
                          const next = [...columns];
                          next[index] = { ...column, comment: event.target.value };
                          onChange(next);
                        }}
                      />
                    ) : (
                      column.comment || "—"
                    )}
                  </td>
                  {editMode ? (
                    <td className="px-3 py-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={t("Remove {kind} {name}", {
                          kind: removeKind,
                          name: column.name || index + 1
                        })}
                        onClick={() => onChange(columns.filter((_, entryIndex) => entryIndex !== index))}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {editMode ? (
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([...columns, emptyColumn()])}>
          <Plus data-icon="inline-start" />
          {addLabel}
        </Button>
      ) : null}
    </div>
  );
}

function KeyValueSection({
  title,
  values,
  editMode,
  onChange
}: {
  title: string;
  values: Record<string, string>;
  editMode: boolean;
  onChange: (values: Record<string, string>) => void;
}) {
  const t = useT();
  const { user: systemAwareUser, system } = partitionTableParameters(values);
  const [entries, setEntries] = useState<Array<{ key: string; value: string; locked?: boolean }>>(() => [
    ...systemAwareUser.map(([key, value]) => ({ key, value, locked: false })),
    ...system.map(([key, value]) => ({ key, value, locked: true }))
  ]);

  const syncFromValues = () => {
    const partitioned = partitionTableParameters(values);
    setEntries([
      ...partitioned.user.map(([key, value]) => ({ key, value, locked: false })),
      ...partitioned.system.map(([key, value]) => ({ key, value, locked: true }))
    ]);
  };

  useEffect(() => {
    if (editMode) return;
    syncFromValues();
  }, [editMode, values]);

  useEffect(() => {
    if (!editMode) return;
    syncFromValues();
  }, [editMode]);

  const toRecord = (next: Array<{ key: string; value: string; locked?: boolean }>) => {
    const record: Record<string, string> = {};
    for (const entry of next) {
      const key = entry.key.trim();
      if (!key) continue;
      record[key] = entry.value;
    }
    return record;
  };

  const commitEntries = (next: Array<{ key: string; value: string; locked?: boolean }>) => {
    setEntries(next);
    onChange(toRecord(next));
  };

  const [search, setSearch] = useState("");
  const shown = editMode
    ? entries
    : entries.filter(({ key, value }) =>
        [key, value].join(" ").toLowerCase().includes(search.trim().toLowerCase())
      );
  return (
    <div className="space-y-2">
      {!editMode && <MetadataSearch value={search} onChange={setSearch} />}
      <Label className="text-xs text-muted-foreground">{title}</Label>
      <div className="workspace-scroll overflow-auto rounded-md border">
        <table className="min-w-full text-[13px]">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5">{t("Key")}</th>
              <th className="px-3 py-1.5">{t("Value")}</th>
              {editMode ? <th className="w-12 px-3 py-1.5" /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={editMode ? 3 : 2} className="px-3 py-1.5 text-muted-foreground">
                  {t("No parameters.")}
                </td>
              </tr>
            ) : (
              shown.map((entry, index) => {
                const locked = entry.locked || isSystemTableParameterKey(entry.key);
                return (
                  <tr key={`param-${index}`} className="border-t">
                    <td className="px-3 py-1.5">
                      {editMode && !locked ? (
                        <Input
                          value={entry.key}
                          className="font-mono text-xs"
                          onChange={(event) => {
                            const next = [...entries];
                            next[index] = { ...entry, key: event.target.value };
                            commitEntries(next);
                          }}
                        />
                      ) : (
                        <span className="font-mono text-xs">
                          {entry.key}
                          {locked ? <span className="ml-1 text-muted-foreground">{t("(system)")}</span> : null}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      {editMode && !locked ? (
                        <Input
                          value={entry.value}
                          onChange={(event) => {
                            const next = [...entries];
                            next[index] = { ...entry, value: event.target.value };
                            commitEntries(next);
                          }}
                        />
                      ) : (
                        entry.value
                      )}
                    </td>
                    {editMode ? (
                      <td className="px-3 py-1.5">
                        {locked ? null : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-label={t("Remove parameter {key}", {
                              key: entry.key || index + 1
                            })}
                            onClick={() => commitEntries(entries.filter((_, entryIndex) => entryIndex !== index))}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {editMode ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setEntries([...entries, { key: "", value: "", locked: false }])}
        >
          <Plus data-icon="inline-start" />
          {t("Add parameter")}
        </Button>
      ) : null}
    </div>
  );
}
