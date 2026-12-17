import { formatModShortcut } from "@/lib/keyboardShortcut";
import { useState } from "react";
import type { EditorView } from "@codemirror/view";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { fieldInfo } from "@/services/emrFields";
import type { TemplateIssue } from "@/services/emrTemplateChecks";

export function FieldHelp({ field }: { field: string }) {
  const t = useT();
  const info = fieldInfo(field);
  return (
    <div className="space-y-3 text-table">
      {info ? (
        <>
          <div className="break-all font-mono font-medium">{field}</div>
          <div className="text-xs text-muted-foreground">
            {info.type} · {info.required ? t("Required") : t("Optional")}
          </div>
          <p>{info.description}</p>
          <pre className="workspace-scroll overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap break-all">
            {info.example}
          </pre>
        </>
      ) : (
        <p className="text-muted-foreground">{t("Place the cursor on an EMR field for help.")}</p>
      )}
      <a
        className="inline-flex min-h-7 items-center text-primary hover:underline"
        target="_blank"
        rel="noreferrer"
        href="https://docs.aws.amazon.com/emr-on-eks/latest/APIReference/API_StartJobRun.html"
      >
        AWS · StartJobRun ↗
      </a>
    </div>
  );
}

const levels = [
  ["error", "Errors", "text-destructive"],
  ["warning", "Warnings", "text-amber-700"],
  ["info", "Pending inputs", "text-primary"]
] as const;

export function TemplateDiagnostics({
  visual,
  onLocate,
  onOpenJson,
  issues,
  editor,
  line,
  column
}: {
  visual?: boolean;
  onLocate: (issue: TemplateIssue) => boolean;
  onOpenJson: () => void;
  issues: TemplateIssue[];
  editor: React.RefObject<EditorView | null>;
  line: number;
  column: number;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [unavailable, setUnavailable] = useState<TemplateIssue>();
  function locateJson({ from, to }: TemplateIssue) {
    if (visual) onOpenJson();
    const view = editor.current;
    view?.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
    requestAnimationFrame(() => view?.focus());
  }
  return (
    <div className="shrink-0 border-t text-xs text-muted-foreground">
      {open && issues.length > 0 && (
        <div className="workspace-scroll max-h-36 overflow-auto border-b bg-muted/30">
          {levels.map(([level, label, color]) =>
            issues
              .filter((item) => item.severity === level)
              .map((issue, i) => {
                const { message, fix } = issue;
                return (
                  <div key={level + i} className="flex items-center px-2 hover:bg-muted">
                    <button
                      type="button"
                      className="flex min-h-8 min-w-0 flex-1 items-center gap-2 px-1 text-left"
                      onClick={() => {
                        if (!visual) return locateJson(issue);
                        setUnavailable(onLocate(issue) ? undefined : issue);
                      }}
                    >
                      <span className={color}>{t(label)}</span>
                      <span className="break-all">{message}</span>
                    </button>
                    {visual && (unavailable === issue || issue.target?.field === "virtualClusterId") && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 shrink-0 text-xs text-primary"
                        onClick={() => locateJson(issue)}
                      >
                        {t("Edit in template JSON")}
                      </Button>
                    )}
                    {fix && !visual && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs text-primary"
                        onClick={() => {
                          editor.current?.dispatch({ changes: fix, userEvent: "input.complete" });
                          editor.current?.focus();
                        }}
                      >
                        {t(fix.insert === undefined ? "Remove field" : "Apply fix")}
                      </Button>
                    )}
                  </div>
                );
              })
          )}
        </div>
      )}
      <div className="flex h-8 items-center justify-between px-3 tabular-nums">
        {issues.length ? (
          <button
            type="button"
            className="flex h-8 items-center gap-3 hover:underline"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {levels.map(([level, label, color]) => {
              const count = issues.filter((item) => item.severity === level).length;
              return count ? (
                <span key={level} className={color}>
                  {t(label)} {count}
                </span>
              ) : null;
            })}
          </button>
        ) : (
          <span className="text-job-success">{t("Local validation passed")}</span>
        )}
        <span>
          {visual ? (
            t("Tab · Switch views") + " · " + formatModShortcut("S") + " " + t("Save") + " · Esc " + t("Cancel")
          ) : (
            <>
              JSON · Ln {line}, Col {column}
            </>
          )}
        </span>
      </div>
    </div>
  );
}
