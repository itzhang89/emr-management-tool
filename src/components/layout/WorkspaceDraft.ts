import { createContext, useContext, useEffect, type RefObject } from "react";

export const WorkspaceDraft = createContext<RefObject<number> | null>(null);

export function useWorkspaceDraft(dirty: boolean) {
  const draft = useContext(WorkspaceDraft);
  useEffect(() => {
    if (!draft || !dirty) return;
    draft.current += 1;
    return () => { draft.current -= 1; };
  }, [draft, dirty]);
}
