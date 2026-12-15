import { useEffect, useState } from "react";
import { FileDown, Info, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AccountList } from "@/components/settings/AccountList";
import { AccountFormDialog } from "@/components/settings/AccountFormDialog";
import { useAwsAccountActivation } from "@/components/settings/AwsAccountActivation";
import { DeleteAccountDialog } from "@/components/settings/DeleteAccountDialog";
import { ImportCliProfileDialog } from "@/components/settings/ImportCliProfileDialog";
import { LanguageCard } from "@/components/settings/LanguageCard";
import { MfaCodeDialog } from "@/components/settings/MfaCodeDialog";
import {
  useAwsAccounts,
  useCancelAwsSsoLogin,
  useDeleteAwsAccount,
  useImportAwsCliProfile,
  useLoadAwsCliProfile,
  useSignOutAwsSso,
  useStartAwsSsoLogin
} from "@/hooks/useAwsSettings";
import { useT } from "@/i18n";
import { getSessionRemaining } from "@/services/authSessionDisplay";
import { readBetaUpdatePreference, writeBetaUpdatePreference } from "@/services/updateChannelPreferences";
import { cliImportPromptReason, shouldPromptCliImport } from "@/services/cliProfileImport";
import { authMethodLabel, type CredentialFormValues } from "@/services/credentialValidation";
import { getReleaseInfo } from "@/services/releaseInfo";
import type { AppError, AwsAccountSummary, AwsCliProfileSummary } from "@/types/domain";

type AccountDialogState =
  | {
      mode: "create";
      createDefaults?: Partial<CredentialFormValues> & {
        notice?: string;
        title?: string;
        description?: string;
      };
    }
  | { mode: "edit"; account: AwsAccountSummary };

export function SettingsPage() {
  const t = useT();
  const releaseInfo = getReleaseInfo();
  const [betaUpdatesEnabled, setBetaUpdatesEnabled] = useState(() => readBetaUpdatePreference());
  const autoUpdateAvailable = releaseInfo.canUseAutoUpdater;

  useEffect(() => {
    writeBetaUpdatePreference(betaUpdatesEnabled);
  }, [betaUpdatesEnabled]);

  const [accountDialog, setAccountDialog] = useState<AccountDialogState | null>(null);
  const [accountPendingDelete, setAccountPendingDelete] = useState<AwsAccountSummary | null>(null);
  const [mfaAccount, setMfaAccount] = useState<AwsAccountSummary | null>(null);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const accounts = useAwsAccounts();
  const importCliProfile = useImportAwsCliProfile();
  const loadCliProfile = useLoadAwsCliProfile();
  const { activateAccount, authenticationDialog, isActivating } = useAwsAccountActivation();
  const deleteAccount = useDeleteAwsAccount();
  const startSsoLogin = useStartAwsSsoLogin();
  const cancelSsoLogin = useCancelAwsSsoLogin();
  const signOutSso = useSignOutAwsSso();

  const openImportDialog = async (profile: AwsCliProfileSummary) => {
    const notice = cliImportPromptReason(profile, accounts.data ?? []);
    try {
      const credentials = await loadCliProfile.mutateAsync(profile.profileName);
      setImportDialogOpen(false);
      setAccountDialog({
        mode: "create",
        createDefaults: {
          title: "Import AWS CLI Profile",
          description: t('Complete the account details for profile "{name}", then save.', {
            name: profile.profileName
          }),
          notice: notice ?? undefined,
          name: credentials.profileName,
          accessKeyId: credentials.accessKeyId,
          secretAccessKey: credentials.secretAccessKey,
          region: credentials.region?.trim() || "",
          makeActive: true
        }
      });
    } catch (error) {
      toast.error(errorMessage(error, "Failed to load AWS CLI profile."));
    }
  };

  const handleImportProfile = (profile: AwsCliProfileSummary) => {
    if (shouldPromptCliImport(profile, accounts.data ?? [])) {
      void openImportDialog(profile);
      return;
    }

    importCliProfile.mutate(
      {
        profileName: profile.profileName,
        name: profile.profileName,
        region: profile.region,
        makeActive: true
      },
      {
        onSuccess: () => {
          toast.success(t("{name} imported.", { name: profile.profileName }));
          setImportDialogOpen(false);
        },
        onError: (error) => toast.error(errorMessage(error, "Failed to import AWS CLI profile."))
      }
    );
  };

  const handleSsoSignIn = (account: AwsAccountSummary) => {
    toast.message(t("Opening the system browser for SSO sign-in..."));
    startSsoLogin.mutate(account.id, {
      onSuccess: (result) => {
        const remaining = getSessionRemaining(result.sessionExpiresAt);
        const base = result.identity
          ? t("Signed in as {arn}", { arn: result.identity.arn })
          : t("SSO sign-in completed.");
        toast.success(
          remaining && remaining.tone !== "expired"
            ? `${base} · ${t("{duration} left", { duration: remaining.durationLabel })}`
            : base
        );
      },
      onError: (error) => toast.error(errorMessage(error, "SSO sign-in failed."))
    });
  };

  const handleSsoSignOut = (account: AwsAccountSummary) => {
    signOutSso.mutate(account.id, {
      onSuccess: () => toast.success(t("Signed out of {name}.", { name: account.name })),
      onError: (error) => toast.error(errorMessage(error, "SSO sign-out failed."))
    });
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <header className="flex items-center gap-2">
        <h1 className="mr-auto text-xl font-bold tracking-tight">{t("Settings")}</h1>
        <Button
          size="sm"
          variant="outline"
          className="bg-card"
          aria-label={t("Import AWS CLI profiles")}
          title={t("Import AWS CLI profiles")}
          onClick={() => setImportDialogOpen(true)}
        >
          <FileDown className="size-4" />
          {t("Import CLI")}
        </Button>
        <Button size="sm" onClick={() => setAccountDialog({ mode: "create" })}>
          <Plus className="size-4" />
          {t("Add account")}
        </Button>
      </header>
      <AccountList
        accounts={accounts.data ?? []}
        loading={accounts.isLoading}
        error={
          accounts.error ? (
            <div className="flex items-center gap-2 p-2">
              <DemoError error={accounts.error} />
              <Button size="sm" variant="outline" onClick={() => void accounts.refetch()}>
                {t("Retry")}
              </Button>
            </div>
          ) : null
        }
        actions={{
          activate: activateAccount,
          edit: (account) => setAccountDialog({ mode: "edit", account }),
          remove: setAccountPendingDelete,
          signIn: handleSsoSignIn,
          signingIn: startSsoLogin.isPending ? startSsoLogin.variables : undefined,
          cancelLogin: (account) => cancelSsoLogin.mutate(account.id),
          signOut: handleSsoSignOut,
          verify: setMfaAccount,
          busy: isActivating || signOutSso.isPending || startSsoLogin.isPending
        }}
      />
      <section className="shrink-0 space-y-2">
        <h2 className="text-sm font-semibold">{t("App preferences")}</h2>
        <div className="divide-y rounded-xl border bg-card text-table font-medium [&>div]:h-11 [&>div]:px-4">
          <LanguageCard />
          <div className="flex items-center gap-3">
            <RefreshCw className="size-4 text-muted-foreground" />
            <label htmlFor="beta-update-toggle">{t("Beta updates")}</label>
            <span className="mr-auto truncate text-xs font-normal text-muted-foreground">
              {autoUpdateAvailable
                ? t("Preview upcoming features")
                : t("Automatic updates are unavailable for this build.")}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex">
                  <Switch
                    id="beta-update-toggle"
                    checked={betaUpdatesEnabled}
                    onCheckedChange={setBetaUpdatesEnabled}
                    disabled={!autoUpdateAvailable}
                    aria-label={t("Beta updates")}
                  />
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {!autoUpdateAvailable
                  ? t("Automatic updates are unavailable for this build.")
                  : betaUpdatesEnabled
                    ? t("On: prereleases of the next version are offered as soon as they are published.")
                    : t("Off: only stable releases are offered. Turn on to preview the next version early.")}
              </TooltipContent>
            </Tooltip>
          </div>
          <div className="flex items-center gap-3">
            <Info className="size-4 text-muted-foreground" />
            <span className="mr-auto">{t("About this app")}</span>
            {releaseInfo.isDevelopment && <Badge variant="secondary">{t("Development")}</Badge>}
            <span className="font-normal tabular-nums text-muted-foreground">v{releaseInfo.version}</span>
          </div>
        </div>
      </section>

      <ImportCliProfileDialog
        open={importDialogOpen}
        pending={importCliProfile.isPending || loadCliProfile.isPending}
        accounts={accounts.data ?? []}
        onOpenChange={setImportDialogOpen}
        onImport={handleImportProfile}
        renderError={(error) => <DemoError error={error} />}
      />
      <AccountFormDialog
        open={Boolean(accountDialog)}
        mode={accountDialog?.mode ?? "create"}
        account={accountDialog?.mode === "edit" ? accountDialog.account : undefined}
        createDefaults={accountDialog?.mode === "create" ? accountDialog.createDefaults : null}
        onOpenChange={(open) => {
          if (!open) setAccountDialog(null);
        }}
      />
      <DeleteAccountDialog
        open={Boolean(accountPendingDelete)}
        accountName={accountPendingDelete?.name}
        pending={deleteAccount.isPending}
        onOpenChange={(open) => {
          if (!open) setAccountPendingDelete(null);
        }}
        onConfirm={() => {
          if (!accountPendingDelete) return;
          deleteAccount.mutate(accountPendingDelete.id, {
            onSuccess: () => {
              toast.success(t("{name} deleted.", { name: accountPendingDelete.name }));
              setAccountPendingDelete(null);
            },
            onError: (error) => toast.error(errorMessage(error, "Failed to delete account."))
          });
        }}
      />
      {authenticationDialog}
      <MfaCodeDialog
        open={Boolean(mfaAccount)}
        accountId={mfaAccount?.id ?? null}
        accountName={mfaAccount?.name}
        onOpenChange={(open) => {
          if (!open) setMfaAccount(null);
        }}
      />
    </div>
  );
}

function DemoError({ error }: { error: unknown }) {
  const t = useT();
  const appError = error as Partial<AppError>;
  return (
    <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
      {appError.code === "DemoModeUnavailable"
        ? t("Settings require the Tauri desktop runtime. Start with npm run tauri -- dev.")
        : errorMessage(error, "Failed to load accounts.")}
    </p>
  );
}

function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return fallback;
}
