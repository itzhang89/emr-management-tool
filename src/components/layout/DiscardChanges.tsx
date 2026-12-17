import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/i18n";

type LeaveIntent = { leave: () => void; stay?: () => void };

export function useDiscardChanges() {
  const t = useT();
  const [intent, setIntent] = useState<LeaveIntent>();
  const requestLeave = useCallback((dirty: boolean, leave: () => void, stay?: () => void) => {
    if (!dirty) return leave();
    setIntent((current) => current ?? { leave, stay });
  }, []);
  const resolve = (discard: boolean) => {
    setIntent(undefined);
    if (discard) intent?.leave();
    else intent?.stay?.();
  };
  const dialog = intent && (
    <Dialog open onOpenChange={(open) => !open && resolve(false)}>
      <DialogContent className="max-w-sm" closeButtonTabIndex={-1}>
        <DialogHeader>
          <DialogTitle>{t("Discard unsaved changes?")}</DialogTitle>
          <DialogDescription>{t("Leaving will discard your unsaved changes.")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => resolve(false)}>
            {t("Keep editing")}
          </Button>
          <Button variant="destructive" onClick={() => resolve(true)}>
            {t("Discard")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { requestLeave, dialog };
}
