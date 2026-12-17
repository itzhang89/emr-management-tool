import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { useDeleteAllChatSessions } from "@/hooks/useChat";
export function StoredConversations() {
  const t = useT();
  const deleteAll = useDeleteAllChatSessions();
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="rounded-xl border bg-card p-4 space-y-3">
      <p className="text-sm font-medium">{t("Stored conversations")}</p>
      <p className="text-xs text-muted-foreground">
        {t(
          "Chat history is saved locally, including any log excerpts tools returned. Assistants are presets and are kept."
        )}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
        <Trash2 className="mr-1.5 size-3.5" />
        {t("Clear all conversations")}
      </Button>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Clear all conversations?")}</DialogTitle>
            <DialogDescription>
              {t(
                "This permanently removes every chat session and message from this app, including stored log excerpts. Your assistants and provider settings are kept. This cannot be undone."
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteAll.isPending}
              onClick={() =>
                deleteAll.mutate(undefined, {
                  onSuccess: (removed) => {
                    toast.success(
                      removed === 1
                        ? t("1 conversation cleared")
                        : t("{count} conversations cleared", { count: removed })
                    );
                    setConfirming(false);
                  },
                  onError: (error: Error) => toast.error(error.message || "Failed to clear conversations")
                })
              }
            >
              {t("Clear all")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
