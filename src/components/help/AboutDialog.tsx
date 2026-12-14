import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UpdateDownloadPercentage } from "@/components/help/UpdateDownloadPercentage";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { appUpdater, type UpdateCheckResult } from "@/services/appUpdater";
import { getReleaseInfo } from "@/services/releaseInfo";

export function AboutDialog({
  open,
  onOpenChange
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const releaseInfo = getReleaseInfo();
  const [availableUpdate, setAvailableUpdate] = useState<Extract<UpdateCheckResult, { status: "available" }> | null>(
    null
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);

  const checkForUpdates = async () => {
    setCheckingUpdate(true);
    setAvailableUpdate(null);
    try {
      const result = await appUpdater.checkForUpdate();
      if (result.status === "unavailable") {
        // `result.reason` is service-produced error/diagnostic text, kept in English.
        toast.info(result.reason);
      } else if (result.status === "no-update") {
        toast.success(t("You are already using the latest version."));
      } else {
        setAvailableUpdate(result);
        toast.success(t("Version {version} is available.", { version: result.version }));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to check for updates.");
    } finally {
      setCheckingUpdate(false);
    }
  };

  const installUpdate = async () => {
    if (!availableUpdate) return;
    setInstallingUpdate(true);
    try {
      await availableUpdate.install(setDownloadPercent);
      toast.success(t("Update installed. Restart the app to use the new version."));
      setAvailableUpdate(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to install update.");
    } finally {
      setInstallingUpdate(false);
      setDownloadPercent(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-2">
            {/* Product name, kept untranslated to match the window title. */}
            <DialogTitle>EMR on EKS Management Tool</DialogTitle>
            {releaseInfo.isDevelopment ? <Badge variant="secondary">{t("Development")}</Badge> : null}
          </div>
          <DialogDescription>{t("Desktop GUI for submitting and managing EMR on EKS jobs.")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1 text-sm">
            <p>
              {t("Version:")} <span className="font-medium">{releaseInfo.version}</span>
            </p>
            <p className="text-muted-foreground">
              {t("Channel:")} {t(releaseInfo.channelLabel)}
            </p>
          </div>

          {availableUpdate ? (
            <p className="text-sm text-muted-foreground">
              {t("Upgrade available:")}{" "}
              <span className="font-medium text-foreground">{availableUpdate.version}</span>
            </p>
          ) : null}

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={checkingUpdate || installingUpdate}
              onClick={availableUpdate ? installUpdate : checkForUpdates}
            >
              {availableUpdate ? (
                <>
                  <Download data-icon="inline-start" />
                  {installingUpdate
                    ? t(downloadPercent === 100 ? "Installing..." : "Downloading update...")
                    : t("Install {version}", { version: availableUpdate.version })}
                </>
              ) : (
                <>
                  <RefreshCw data-icon="inline-start" />
                  {checkingUpdate ? t("Checking...") : t("Check for updates")}
                </>
              )}
            </Button>
            {installingUpdate ? <UpdateDownloadPercentage percent={downloadPercent} /> : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
