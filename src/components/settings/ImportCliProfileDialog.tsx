import type { ReactNode } from "react";
import { Check, Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAwsCliProfiles } from "@/hooks/useAwsSettings";
import { useT } from "@/i18n";
import { findAccountForProfileName } from "@/services/cliProfileImport";
import type { AwsAccountSummary, AwsCliProfileSummary } from "@/types/domain";

type ImportCliProfileDialogProps = {
  open: boolean;
  pending?: boolean;
  accounts: AwsAccountSummary[];
  onOpenChange: (open: boolean) => void;
  onImport: (profile: AwsCliProfileSummary) => void;
  renderError: (error: unknown) => ReactNode;
};

export function ImportCliProfileDialog({
  open,
  pending,
  accounts,
  onOpenChange,
  onImport,
  renderError
}: ImportCliProfileDialogProps) {
  const t = useT();
  const cliProfiles = useAwsCliProfiles();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl rounded-xl bg-card p-5">
        <DialogHeader>
          <DialogTitle>{t("Import AWS CLI Profiles")}</DialogTitle>
          <DialogDescription className="text-xs">
            {t("Import local AWS CLI static credential profiles. If the profile is missing a region or the name is already used, you will complete the details in the add-account form.")}
          </DialogDescription>
        </DialogHeader>
        <div className="account-switch-list max-h-[min(60vh,26rem)] divide-y overflow-y-auto rounded-lg border">
          {cliProfiles.isLoading ? (
            <p className="text-sm text-muted-foreground">{t("Scanning AWS CLI profiles...")}</p>
          ) : null}
          {cliProfiles.error ? renderError(cliProfiles.error) : null}
          {cliProfiles.data?.length === 0 ? (
            <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
              {t("No AWS CLI profiles were found in the local credentials or config files.")}
            </p>
          ) : null}
          {cliProfiles.data?.map((profile) => {
            const importedAs = findAccountForProfileName(profile, accounts);
            const alreadyImported = Boolean(importedAs);
            return (
              <div
                key={profile.profileName}
                className="flex items-center justify-between gap-3 rounded-md px-3 py-2 hover:bg-muted/40"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate text-table font-medium">{profile.profileName}</p>
                    {alreadyImported ? (
                      <Badge
                        variant="outline"
                        className="gap-1 border-primary/40 px-1.5 py-0 text-[10px] font-medium uppercase tracking-wide text-primary"
                      >
                        <Check className="size-3" aria-hidden />
                        {t("Imported")}
                      </Badge>
                    ) : profile.canImport ? (
                      <Badge
                        variant="secondary"
                        className="px-1.5 py-0 text-[10px] font-medium uppercase tracking-wide"
                      >
                        {t("Importable")}
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="px-1.5 py-0 text-[10px] font-medium uppercase tracking-wide"
                      >
                        {t("Unsupported")}
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {profile.region ?? t("No region")} ·{" "}
                    {profile.accessKeyIdMasked ?? t("No static access key")}
                  </p>
                  {alreadyImported ? (
                    <p className="truncate text-[11px] text-muted-foreground">
                      {t("Already imported as “{name}”.", { name: importedAs?.name ?? "" })}
                    </p>
                  ) : profile.importError ? (
                    <p className="truncate text-[11px] text-muted-foreground">{profile.importError}</p>
                  ) : null}
                </div>
                {alreadyImported ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={0} className="shrink-0">
                        <Button type="button" variant="outline" size="sm" className="h-8" disabled>
                          <Download data-icon="inline-start" className="size-4" />
                          {t("Import")}
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {t("An account named “{name}” already exists.", {
                        name: importedAs?.name ?? ""
                      })}
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    disabled={!profile.canImport || pending}
                    onClick={() => onImport(profile)}
                  >
                    <Download data-icon="inline-start" className="size-4" />
                    {t("Import")}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
        <DialogFooter className="border-t pt-3">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
