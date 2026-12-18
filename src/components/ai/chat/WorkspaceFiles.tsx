import { createContext, useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useActiveAwsAccount } from "@/hooks/useAwsSettings";
import { useWorkspaces, type WorkspaceAccount } from "@/hooks/useWorkspaces";
import { useT } from "@/i18n";
import { tauriClient } from "@/services/tauriClient";
export const WorkspaceS3Navigation = createContext<((uri: string) => void) | undefined>(undefined);
type FileRef = { path: string; line?: number };
export function WorkspaceFiles({ result }: { result: Record<string, unknown> }) {
  const { data: account } = useActiveAwsAccount();
  if (!account || typeof result.workspaceId !== "string") return null;
  const files: FileRef[] =
    typeof result.path === "string"
      ? [{ path: result.path, line: Number(result.startLine) || 1 }]
      : Array.isArray(result.matches)
        ? result.matches.filter((v) => typeof v?.path === "string" && !v.path.endsWith("/"))
        : [];
  return (
    <Files
      key={JSON.stringify([account.id, account.region, result.workspaceId])}
      account={account}
      id={result.workspaceId}
      files={files}
      partial={result.partial === true}
      limitReached={result.limitReached === true}
    />
  );
}
function Files({
  account,
  id,
  files,
  partial,
  limitReached
}: {
  account: WorkspaceAccount;
  id: string;
  files: FileRef[];
  partial: boolean;
  limitReached: boolean;
}) {
  const t = useT();
  const onOpenS3 = useContext(WorkspaceS3Navigation);
  const [file, open] = useState<FileRef>();
  const [expanded, expand] = useState(false);
  const scope = useWorkspaces(account);
  const w = scope.data?.find((w) => w.id === id && w.config.enabled);
  const preview = useQuery({
    queryKey: ["workspace-preview", account.id, account.region, id, file?.path, file?.line],
    gcTime: 0,
    retry: false,
    enabled: !!file && !!w?.config.read,
    queryFn: () => tauriClient.workspacePreview(account.id, account.region, id, file!.path, file!.line ?? 1)
  });
  if (!w) return null;
  return (
    <div className="space-y-0.5 px-1 pb-1 text-xs">
      {(expanded ? files : files.slice(0, 3)).map((v, i) => (
        <button
          key={i}
          type="button"
          className="flex min-h-7 w-full items-center gap-1.5 rounded px-1.5 text-left font-mono text-primary hover:bg-muted disabled:text-muted-foreground"
          disabled={!w.config.read}
          title={w.config.name + " / " + v.path}
          onClick={() => open(v)}
        >
          <FileText className="size-3.5 shrink-0" />
          <span className="truncate">{v.path}</span>
          {v.line && <span>:{v.line}</span>}
        </button>
      ))}
      {files.length > 3 && (
        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => expand(!expanded)}>
          {expanded ? t("Collapse") : t("View all") + " (" + files.length + ")"}
        </Button>
      )}
      {partial && (
        <p className="px-1.5 py-1 text-muted-foreground">
          {t(
            limitReached
              ? "This reply reached its file content limit. Ask about a smaller range in your next message."
              : "Partial results. Narrow the file pattern or line range."
          )}
        </p>
      )}
      {file && w.config.read && (
        <Dialog open onOpenChange={(v) => !v && open(undefined)}>
          <DialogContent className="max-w-3xl">
            <DialogTitle className="truncate pr-6 text-base">{w.config.name}</DialogTitle>
            <DialogDescription className="break-all font-mono text-xs">
              {file.path} · {t("Current file · read only")}
            </DialogDescription>
            <pre className="workspace-scroll max-h-[60vh] overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-5">
              {preview.error
                ? t(preview.error.message)
                : preview.data?.lines.length === 0
                  ? t("No lines in this range.")
                  : (preview.data?.lines.map((line, i) => (
                      <span
                        key={i}
                        className={
                          preview.data.startLine + i === file.line ? "block bg-primary/10 text-primary" : "block"
                        }
                      >
                        {line}
                      </span>
                    )) ?? t("Loading…"))}
            </pre>
            {onOpenS3 && w.root.startsWith("s3://") && preview.data && (
              <Button
                size="sm"
                variant="outline"
                className="justify-self-end"
                onClick={() => onOpenS3(w.root.replace(/\/?$/, "/") + file.path)}
              >
                {t("Open in S3 Browser")}
              </Button>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
