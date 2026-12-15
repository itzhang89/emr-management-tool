import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMigrateSecret } from "@/hooks/useSecrets";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import type { AwsAccountSummary, SecretSummary } from "@/types/domain";

export function MigrateSecretDialog({
  source,
  account,
  close,
  created
}: {
  source: SecretSummary;
  account: AwsAccountSummary;
  close: () => void;
  created: (destination: SecretSummary) => void;
}) {
  const t = useT();
  const migrate = useMigrateSecret();
  const [name, setName] = useState(source.name);
  const newName = name.trim();
  const invalid = !newName || newName === source.name;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !migrate.isPending) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Migrate to a new name")}</DialogTitle>
          <DialogDescription>
            {account.name} · {account.region}
          </DialogDescription>
        </DialogHeader>
        <p className="wrap-anywhere font-mono text-xs text-muted-foreground">{source.name}</p>
        <p className="text-table text-muted-foreground">
          {t(
            "Copies the current value and description into a new secret. Tags, rotation, and resource policies must be configured separately."
          )}
        </p>
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (invalid || migrate.isPending) return;
            try {
              created(
                await migrate.mutateAsync({
                  secretId: source.arn,
                  name: newName,
                  accountId: account.id,
                  region: account.region
                })
              );
            } catch {
              // The mutation error is displayed inside the dialog.
            }
          }}
        >
          <Label htmlFor="new-secret-name">{t("New secret name")}</Label>
          <Input
            id="new-secret-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={512}
            disabled={migrate.isPending}
            className="font-mono"
            spellCheck={false}
          />
          {migrate.isError && (
            <p role="alert" className="text-table text-job-failed">
              {formatAppError(migrate.error, "Failed to migrate secret.")}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={migrate.isPending} onClick={close}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={invalid || migrate.isPending}>
              {t("Create Secret")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
