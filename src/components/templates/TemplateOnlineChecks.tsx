import { useState } from "react";
import { Cloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { parseS3ObjectUri } from "@/services/s3PathUtils";
import { tauriClient } from "@/services/tauriClient";
import { formatAppError } from "@/services/appErrorMessage";

type Check = { found?: boolean; error?: string };

export function TemplateOnlineChecks({ accountId, entry, arn }: { accountId: string; entry: string; arn: string }) {
  const t = useT();
  const [results, setResults] = useState<Check[]>();
  const [busy, setBusy] = useState(false);
  const object = parseS3ObjectUri(entry);
  const targets = [
    {
      label: t("Entry file"),
      value: entry,
      check: async () => {
        if (!object) throw new Error(t("Spark entry point must be an S3 URI."));
        return tauriClient.s3ObjectExists({ accountId, bucket: object.bucket, key: object.key });
      }
    },
    { label: t("Execution role"), value: arn, check: () => tauriClient.executionRoleExists({ accountId, arn }) }
  ];
  const check = async () => {
    setBusy(true);
    setResults(undefined);
    const response = await Promise.all(
      targets.map(async (target) => {
        try {
          return { found: await target.check() };
        } catch (error) {
          return { error: formatAppError(error, t("Unable to verify")) };
        }
      })
    );
    setResults(response);
    setBusy(false);
  };
  return (
    <div className="space-y-2 border-t pt-3 text-xs">
      <Button variant="outline" size="sm" disabled={busy} onClick={check}>
        <Cloud className="size-4" />
        {busy ? t("Checking…") : t("Check S3 and IAM")}
      </Button>
      <p className="text-muted-foreground">
        {t("Checks existence using the active account. This does not verify execution permissions.")}
      </p>
      <div aria-live="polite">
        {results?.map(({ found, error }, index) => (
          <div key={index} className="py-1">
            <div className="flex justify-between gap-1">
              <span>{targets[index].label}</span>
              <span className={found ? "text-job-success" : error ? "text-amber-700" : "text-destructive"}>
                {error ? t("Unable to verify") : found ? t("Found") : t("Not found")}
              </span>
            </div>
            <p className="mt-1 break-all font-mono text-muted-foreground">{targets[index].value}</p>
            {error && <p className="break-all text-muted-foreground">{error}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
