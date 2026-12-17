import { emrCompletions, enclosingField } from "@/services/emrFields";
import type { TemplateIssue } from "@/services/emrTemplateChecks";
import { syntaxTree, foldGutter, foldKeymap, syntaxHighlighting, HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { searchKeymap } from "@codemirror/search";
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { setDiagnostics, linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { Compartment, EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers, tooltips, ViewPlugin } from "@codemirror/view";
import { useEffect, useMemo, useRef, type JSX } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  createTemplateVariableCompletion,
  diagnoseUnknownTemplateVariables,
  scanTemplateVariables
} from "@/services/jsonTemplateVariables";

const jsonHighlight = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--color-job-running)" },
  { tag: tags.string, color: "var(--color-job-success)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--color-primary)" }
]);

const editorTheme = EditorView.theme({
  "&.cm-editor": {
    fontSize: "13px",
    fontFamily: "var(--font-mono)",
    backgroundColor: "var(--color-background)",
    color: "var(--color-foreground)",
    height: "100%",
    width: "100%",
    maxWidth: "100%",
    minHeight: "140px"
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "inherit",
    width: "100%",
    maxWidth: "100%"
  },
  "&.cm-focused": {
    outline: "2px solid color-mix(in srgb, var(--color-ring) 35%, transparent)",
    outlineOffset: "-1px"
  },
  ".cm-content": {
    padding: "8px 0",
    minHeight: "124px",
    caretColor: "var(--color-foreground)"
  },
  ".cm-gutters": {
    backgroundColor: "var(--color-muted)",
    color: "var(--color-muted-foreground)",
    borderRight: "1px solid var(--color-border)"
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--color-muted) 85%, var(--color-foreground) 15%)"
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--color-muted) 65%, transparent)"
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--color-primary) 28%, transparent) !important"
  },
  ".cm-cursor": {
    borderLeftColor: "var(--color-foreground)"
  },
  ".cm-diagnostic-error": {
    borderLeft: "3px solid var(--color-destructive)"
  },
  ".cm-diagnostic-warning": {
    borderLeft: "3px solid hsl(45 93% 47%)"
  },
  ".cm-template-variable": {
    color: "hsl(271 81% 56%)",
    fontWeight: "600"
  },
  ".cm-tooltip": {
    zIndex: "80",
    backgroundColor: "var(--color-popover)",
    color: "var(--color-popover-foreground)",
    border: "1px solid var(--color-border)"
  },
  ".cm-tooltip.cm-tooltip-autocomplete": {
    fontSize: "11px",
    fontFamily: "var(--font-mono)",
    backgroundColor: "var(--color-popover)",
    color: "var(--color-popover-foreground)",
    border: "1px solid var(--color-border)"
  }
});

const fillHeightTheme = EditorView.theme({
  "&.cm-editor": {
    height: "100%",
    maxHeight: "100%",
    minHeight: "0"
  },
  ".cm-scroller": {
    overflow: "auto",
    height: "100%"
  },
  ".cm-content": {
    minHeight: "0"
  }
});

const noVariables: string[] = [];

function createVariableExtensions(getKnown: () => string[], emr: boolean, detail: (key: string) => string | undefined): Extension {
  const templateVariableDecoration = Decoration.mark({ class: "cm-template-variable" });
  const templateVariableHighlights = ViewPlugin.fromClass(
    class {
      decorations;

      constructor(view: EditorView) {
        this.decorations = this.buildDecorations(view);
      }

      update(update: { docChanged: boolean; view: EditorView }) {
        if (update.docChanged) {
          this.decorations = this.buildDecorations(update.view);
        }
      }

      private buildDecorations(view: EditorView) {
        const builder = new RangeSetBuilder<Decoration>();
        for (const match of scanTemplateVariables(view.state.doc.toString())) {
          builder.add(match.from, match.to, templateVariableDecoration);
        }
        return builder.finish();
      }
    },
    {
      decorations: (plugin) => plugin.decorations
    }
  );

  return [
    emr ? [] : linter((view) =>
      diagnoseUnknownTemplateVariables(view.state.doc.toString(), getKnown()).map(
        (issue): Diagnostic => ({
          from: issue.from,
          to: issue.to,
          severity: issue.severity,
          message: issue.message
        })
      )
    ),
    templateVariableHighlights,
    autocompletion({
      activateOnTyping: true,
      override: [createTemplateVariableCompletion(getKnown, detail), ...(emr ? [emrCompletions] : [])]
    })
  ];
}

export function JsonTemplateEditor({
  value,
  editorRef,
  onChange,
  knownVariables = noVariables,
  issues, variableDetail, onCursor,
  className,
  readOnly = false,
  enableTemplateVariables = true,
  fillHeight = false
}: {
  value: string;
  editorRef?: React.RefObject<EditorView | null>;
  onChange: (value: string) => void;
  knownVariables?: string[];
  issues?: TemplateIssue[];
  variableDetail?: (key: string) => string | undefined;
  onCursor?: (field: string, line: number, column: number) => void;
  className?: string;
  readOnly?: boolean;
  enableTemplateVariables?: boolean;
  /** Constrain editor to parent height and scroll overflow inside the viewport. */
  fillHeight?: boolean;
}): JSX.Element {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const syncing = useRef(false);
  const onChangeRef = useRef(onChange);
  const knownRef = useRef(knownVariables);

  const emr = issues !== undefined;
  const detailRef = useRef(variableDetail);
  const cursorRef = useRef(onCursor);
  detailRef.current = variableDetail;
  cursorRef.current = onCursor;
  onChangeRef.current = onChange;
  knownRef.current = knownVariables;

  const compartments = useMemo(
    () => ({
      variables: new Compartment(),
      readOnly: new Compartment()
    }),
    []
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const dialog = container.closest<HTMLElement>('[role="dialog"], [data-template-editor]');
    const tooltipHost = dialog ? document.createElement("div") : null;
    if (tooltipHost) {
      tooltipHost.className = "pointer-events-none absolute inset-0 [&_.cm-tooltip]:pointer-events-auto";
      dialog?.appendChild(tooltipHost);
    }

    const updateListener = EditorView.updateListener.of((update) => {
      if (cursorRef.current && (update.selectionSet || update.docChanged)) {
        const pos = update.state.selection.main.head;
        const line = update.state.doc.lineAt(pos);
        cursorRef.current(enclosingField(syntaxTree(update.state).resolveInner(pos, -1), update.state.doc.toString()), line.number, pos - line.from + 1);
      }
      if (update.docChanged && !syncing.current && !update.state.readOnly) {
        onChangeRef.current(update.state.doc.toString());
      }
    });

    const extensions: Extension[] = [
      lineNumbers(),
      foldGutter(),
      syntaxHighlighting(jsonHighlight),
      drawSelection(),
      highlightActiveLine(),
      history(),
      keymap.of([...searchKeymap, ...foldKeymap, ...defaultKeymap, ...historyKeymap]),
      EditorView.lineWrapping,
      json(),
      emr ? [] : linter(jsonParseLinter()),
      lintGutter(),
      tooltips(tooltipHost ? {
        parent: tooltipHost,
        position: "absolute",
        tooltipSpace: () => tooltipHost.getBoundingClientRect()
      } : { parent: document.body }),
      editorTheme,
      ...(fillHeight ? [fillHeightTheme] : []),
      compartments.variables.of(
        enableTemplateVariables ? createVariableExtensions(() => knownRef.current, emr, key => detailRef.current?.(key)) : []
      ),
      compartments.readOnly.of(EditorState.readOnly.of(readOnly)),
      updateListener
    ];

    const view = new EditorView({
      state: EditorState.create({ doc: value, extensions }),
      parent: container
    });
    viewRef.current = view;
    if (editorRef) editorRef.current = view;

    return () => {
      if (editorRef) editorRef.current = null;
      view.destroy();
      tooltipHost?.remove();
      viewRef.current = null;
    };
  }, [compartments, editorRef, fillHeight, emr]);

  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      syncing.current = true;
      try {
        const scrollTop = view.scrollDOM.scrollTop;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
        if (view.state.readOnly) view.scrollDOM.scrollTop = scrollTop;
      } finally {
        syncing.current = false;
      }
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !issues || view.state.doc.toString() !== value) return;
    view.dispatch(setDiagnostics(view.state, issues.map(({ fix, ...issue }) => ({
      ...issue,
      actions: fix ? [{ name: t(fix.insert === undefined ? "Remove field" : "Apply fix"), apply(target) {
        if (target.state.doc.toString() === value) target.dispatch({ changes: fix, userEvent: "input.complete" });
      } }] : undefined
    }))));
  }, [issues, value, t]);

  useEffect(() => {
    const view = viewRef.current;
    if (view) {
      view.dispatch({
        effects: compartments.variables.reconfigure(
          enableTemplateVariables ? createVariableExtensions(() => knownRef.current, emr, key => detailRef.current?.(key)) : []
        )
      });
    }
  }, [knownVariables, compartments, enableTemplateVariables, emr]);

  useEffect(() => {
    const view = viewRef.current;
    if (view) {
      view.dispatch({
        effects: compartments.readOnly.reconfigure(EditorState.readOnly.of(readOnly))
      });
    }
  }, [readOnly, compartments]);

  return (
    <div
      ref={containerRef}
      role="textbox"
      aria-label={t("Payload JSON")}
      aria-multiline="true"
      className={cn(
        "json-template-editor w-full min-w-0 max-w-full overflow-hidden rounded-lg border bg-background",
        fillHeight ? "h-full min-h-0" : "min-h-[140px] shrink-0",
        className
      )}
    />
  );
}
