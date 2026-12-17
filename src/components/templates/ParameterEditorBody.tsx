import { useCallback, useRef, type ReactNode } from "react";

type Props = {
  textMode: boolean;
  count: number;
  maxRows?: number;
  children: ReactNode;
};

// Keep the same footprint in both views. Each row includes its gap and focus ring.
export function ParameterEditorBody({ textMode, count, maxRows, children }: Props) {
  const tableScroll = useRef(0);
  const restoreScroll = useCallback((node: HTMLDivElement | null) => {
    if (node) node.scrollTop = tableScroll.current;
  }, []);
  const height = 4 + 40 * Math.min(maxRows ?? Infinity, Math.max(1, count));
  return (
    <div style={textMode || maxRows ? { height } : { minHeight: height }} className="min-w-0">
      {textMode ? (
        <div className="flex h-full flex-col gap-1 p-1">{children}</div>
      ) : (
        <div
          key="table"
          ref={restoreScroll}
          onScroll={(event) => {
            tableScroll.current = event.currentTarget.scrollTop;
          }}
          className={
            maxRows
              ? "workspace-scroll h-full space-y-1.5 overflow-y-auto p-1 [overscroll-behavior:auto]"
              : "space-y-1.5 p-1"
          }
        >
          {children}
        </div>
      )}
    </div>
  );
}

export const parameterTextClass =
  "workspace-scroll min-h-0 flex-1 resize-none py-2 font-mono text-xs [overscroll-behavior:auto]";
