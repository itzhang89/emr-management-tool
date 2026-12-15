import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog";
import { useT } from "@/i18n";
import type { SecretSummary } from "@/types/domain";
import { useDeleteSecret } from "@/hooks/useSecrets";
import { formatAppError } from "@/services/appErrorMessage";
import { toast } from "sonner";
import { useState } from "react";

const DEFAULT_RECOVERY_DAYS = 7;

/**
 * Deleting is open to everyone, so the dialog asks for the exact secret name back
 * before it arms the destructive button.
 */
export function deleteConfirmationMatches(typed: string, secretName: string | undefined): boolean {
  if (!secretName) return false;
  return typed.trim() === secretName;
}

export function DeleteSecretDialog({
  pendingDelete,
  context,
  closeDelete,
  onDeleted
}: {
  pendingDelete: SecretSummary;
  context: string;
  closeDelete: () => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const deleteSecret = useDeleteSecret();
  const [confirmName, setConfirmName] = useState("");
  const handleDelete = async () => {
    if (!pendingDelete) return;
    if (!deleteConfirmationMatches(confirmName, pendingDelete.name)) return;
    try {
      const result = await deleteSecret.mutateAsync({
        secretId: pendingDelete.arn,
        recoveryWindowInDays: DEFAULT_RECOVERY_DAYS
      });
      toast.success(
        t('Secret "{name}" scheduled for deletion (recovery window {days} days).', {
          name: result.name,
          days: DEFAULT_RECOVERY_DAYS
        })
      );
      onDeleted();
    } catch (error) {
      toast.error(formatAppError(error, "Failed to delete secret."));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !deleteSecret.isPending) closeDelete();
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Delete secret?")}</DialogTitle>
          <DialogDescription>{context}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <p className="min-w-0 wrap-anywhere">
            {t(
              '"{name}" will be scheduled for deletion with a {days}-day recovery window. It can be restored from the AWS console until then.',
              { name: pendingDelete?.name ?? "", days: DEFAULT_RECOVERY_DAYS }
            )}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm-secret-name">{t("Type the secret name to confirm:")}</Label>
          <Input
            id="confirm-secret-name"
            value={confirmName}
            onChange={(event) => setConfirmName(event.target.value)}
            placeholder={pendingDelete?.name}
            autoComplete="off"
            spellCheck={false}
            className="font-mono text-sm"
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={deleteSecret.isPending} onClick={closeDelete}>
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleDelete}
            disabled={deleteSecret.isPending || !deleteConfirmationMatches(confirmName, pendingDelete?.name)}
          >
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
