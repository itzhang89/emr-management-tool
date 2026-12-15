import { useState } from "react";
import { Ellipsis, Pin, LoaderCircle, Pencil, Plug, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DbKindIcon, dbKindLabel } from "@/components/dbhub/DbKindIcon";
import { useSetDbConnectionFlags, useTestDbConnection } from "@/hooks/useDbHub";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import type {
  DbConnection,
  DbConnectionFlags,
  DbReadOnlyPolicy,
  DbTestResult,
  NetworkProfile
} from "@/types/domain";

/** What the AI's mode is called. */
function modeLabel(mode: DbReadOnlyPolicy): string {
  return mode === "observer" ? "Observer" : mode === "confirm" ? "Confirm" : "Free";
}

/**
 * What a mode means for the SQL tool the AI gets on this connection.
 *
 * Confirm parks a write in chat until the person clicks the button; Free runs
 * the same statements the human gate would allow without that extra click.
 */
function modeHint(mode: DbReadOnlyPolicy): string {
  return mode === "observer"
    ? "Reads only."
    : mode === "confirm"
      ? "Reads freely; changes wait for your Confirm in chat."
      : "Reads and allowed changes run without asking.";
}

export function ConnectionRow({
  connection,
  profiles,
  onEdit,
  onOpen,
  onDelete
}: {
  connection: DbConnection;
  profiles: NetworkProfile[];
  onEdit?: (connection: DbConnection) => void;
  onOpen?: (id: string) => void;
  onDelete?: (connection: DbConnection) => void;
}) {
  const t = useT();
  const setFlags = useSetDbConnectionFlags();
  const testConnection = useTestDbConnection();
  const [open, setOpen] = useState(false);
  const [testResult, setTestResult] = useState<DbTestResult>();

  /**
   * Probe the saved connection and keep the answer on the card. The toast is
   * the notification; the line below is what is still there when it has faded.
   */
  const test = () => {
    setTestResult(undefined);
    testConnection.mutate(connection.id, {
      onSuccess: (result) => {
        setTestResult(result);
        if (result.ok) {
          toast.success(`${result.message} (${result.latencyMs}ms)`);
        } else {
          toast.error(result.message);
        }
      },
      onError: (error) => toast.error(formatAppError(error, "Test failed."))
    });
  };

  const update = (flags: DbConnectionFlags) => {
    setFlags.mutate(
      { connectionId: connection.id, flags },
      {
        onSuccess: (updated) => {
          const parts: string[] = [];
          if (flags.showAsTab !== undefined) {
            parts.push(t(flags.showAsTab ? "pinned to tabs" : "removed from tabs"));
          }
          if (flags.allowWrites !== undefined) {
            parts.push(t(flags.allowWrites ? "writes allowed" : "writes disabled"));
          }
          if (flags.enabledForAi !== undefined) {
            parts.push(t(flags.enabledForAi ? "enabled for AI" : "disabled for AI"));
          }
          if (flags.aiReadOnlyPolicy !== undefined) {
            parts.push(t("AI set to {mode}", { mode: t(modeLabel(flags.aiReadOnlyPolicy)) }));
          }
          toast.success(t("{name}: {items}.", { name: updated.name, items: parts.join(", ") }));
        },
        onError: (error) => toast.error(formatAppError(error, "Failed to update connection."))
      }
    );
  };

  const profile = profiles.find((entry) => entry.id === connection.networkProfileId);
  const kindLabel = dbKindLabel(connection.kind);

  const endpoint = [kindLabel, connection.host + ":" + connection.port, connection.database]
    .filter(Boolean)
    .join(" · ");
  const route = profile ? profile.name + " (" + profile.transport.type + ")" : t("Direct connection");
  const result = testResult && testResult.message + (testResult.ok ? " (" + testResult.latencyMs + " ms)" : "");
  return (
    <tr className="h-14 border-t hover:bg-muted/40 text-[13px]">
      <td className="px-4">
        <div className="flex items-center gap-2.5">
          <DbKindIcon kind={connection.kind} className="size-4 shrink-0" />
          <div className="min-w-0">
            <button
              type="button"
              className="flex max-w-full items-center gap-1.5 h-7 font-medium hover:text-primary"
              title={connection.name}
              onClick={() => onOpen?.(connection.id)}
            >
              <span className="truncate">{connection.name}</span>
              {connection.showAsTab && (
                <Pin className="size-3 text-muted-foreground shrink-0" aria-label={t("Show as tab")} />
              )}
            </button>
            <p className="truncate text-xs font-mono text-muted-foreground" title={endpoint}>
              {endpoint}
            </p>
          </div>
        </div>
      </td>
      <td className="px-2">
        <p className="truncate" title={route}>
          {route}
        </p>
        <p className="truncate text-xs text-muted-foreground" title={connection.username}>
          {connection.username}
        </p>
      </td>
      <td className="px-2">
        <span
          className={cn(
            "rounded-md px-2 py-1 text-xs font-medium",
            connection.allowWrites ? "bg-amber-50 text-amber-800" : "bg-muted text-muted-foreground"
          )}
        >
          {t(connection.allowWrites ? "Writable" : "Read-only")}
        </span>
      </td>
      <td
        className="px-2 text-xs"
        title={connection.enabledForAi ? t(modeHint(connection.aiReadOnlyPolicy)) : undefined}
      >
        {connection.enabledForAi ? t(modeLabel(connection.aiReadOnlyPolicy)) : t("Disabled")}
      </td>
      <td className="pr-3">
        <div className="flex items-center justify-end gap-1">
          {result && (
            <span
              role="status"
              title={result}
              className={cn("truncate text-xs", testResult?.ok ? "text-emerald-700" : "text-destructive")}
            >
              {result}
            </span>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label={t("Test {name}", { name: connection.name })}
                disabled={testConnection.isPending}
                onClick={test}
              >
                {testConnection.isPending ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <Plug className="size-3.5" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("Test connection")}</TooltipContent>
          </Tooltip>
          {onEdit ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0"
                  aria-label={t("Edit {name}", { name: connection.name })}
                  onClick={() => onEdit(connection)}
                >
                  <Pencil className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("Edit connection")}</TooltipContent>
            </Tooltip>
          ) : null}

          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label={t("Manage {name}", { name: connection.name })}
              >
                <Ellipsis className="size-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="workspace-scroll max-h-[75vh] overflow-auto w-80 space-y-3">
              <div className="break-all text-sm font-medium">
                {connection.name}
                <p className="text-xs text-muted-foreground">
                  {connection.authMode === "aws_secret"
                    ? (connection.secretName ?? connection.secretArn?.split(":").pop())
                    : t("Local password")}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() => {
                  setOpen(false);
                  onOpen?.(connection.id);
                }}
              >
                {t("Open query")}
              </Button>
              <div className="space-y-3 border-t pt-3">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={`tab-${connection.id}`} className="text-sm font-normal">
                    {t("Show as tab")}
                  </Label>
                  <Switch
                    id={`tab-${connection.id}`}
                    checked={connection.showAsTab}
                    disabled={setFlags.isPending}
                    onCheckedChange={(checked) => update({ showAsTab: checked })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <Label htmlFor={`writes-${connection.id}`} className="text-sm font-normal">
                      {t("Allow writes")}
                    </Label>
                    <p className="text-xs text-muted-foreground">{t("Allow changes in manual queries")}</p>
                  </div>
                  <Switch
                    id={`writes-${connection.id}`}
                    checked={connection.allowWrites}
                    disabled={setFlags.isPending}
                    onCheckedChange={(checked) => update({ allowWrites: checked })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <Label htmlFor={`ai-${connection.id}`} className="text-sm font-normal">
                      {t("Enabled for AI")}
                    </Label>
                    <p className="text-xs text-muted-foreground">{t("AI access follows the selected policy")}</p>
                  </div>
                  <Switch
                    id={`ai-${connection.id}`}
                    checked={connection.enabledForAi}
                    disabled={setFlags.isPending}
                    onCheckedChange={(checked) => update({ enabledForAi: checked })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <Label htmlFor={`ai-mode-${connection.id}`} className="text-sm font-normal">
                      {t("AI may")}
                    </Label>
                    <p className="text-xs text-muted-foreground">{t(modeHint(connection.aiReadOnlyPolicy))}</p>
                  </div>
                  {/* Greyed with the switch above it rather than removed: a mode with no
              tool to govern is not a mode, and an empty gap would read as a
              missing feature instead of a disabled one. */}
                  <Select
                    value={connection.aiReadOnlyPolicy}
                    disabled={setFlags.isPending || !connection.enabledForAi}
                    onValueChange={(next) => update({ aiReadOnlyPolicy: next as DbReadOnlyPolicy })}
                  >
                    <SelectTrigger
                      id={`ai-mode-${connection.id}`}
                      className="h-8 w-32 shrink-0 text-xs"
                      aria-label={t("AI may")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(["observer", "confirm", "free"] as DbReadOnlyPolicy[]).map((mode) => (
                        <SelectItem key={mode} value={mode} className="text-xs">
                          {t(modeLabel(mode))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {onDelete && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-destructive"
                  aria-label={t("Delete {name}", { name: connection.name })}
                  onClick={() => {
                    setOpen(false);
                    onDelete(connection);
                  }}
                >
                  <Trash2 className="size-4" />
                  {t("Delete connection")}
                </Button>
              )}
            </PopoverContent>
          </Popover>
        </div>
      </td>
    </tr>
  );
}
