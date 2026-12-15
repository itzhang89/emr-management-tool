import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  CopyPlus,
  Ellipsis,
  Eye,
  EyeOff,
  Pencil,
  Replace,
  Trash2
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useT } from "@/i18n";
import { formatAppError } from "@/services/appErrorMessage";
import { secretArnSegment } from "@/services/secretEditor";
import { tauriClient } from "@/services/tauriClient";
import type { SecretSummary } from "@/types/domain";

export function useSecretRead(arn?: string) {
  const [result, setResult] = useState<{ value?: string; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!arn) return;
    let current = true;
    setResult({});
    tauriClient.getSecretValue(arn).then(
      ({ value }) => {
        if (current) setResult({ value });
      },
      (error) => {
        if (current) setResult({ error: formatAppError(error, "Failed to load secret value.") });
      }
    );
    return () => {
      current = false;
    };
  }, [arn, attempt]);
  return { ...result, retry: () => setAttempt((previous) => previous + 1) };
}

export function RevealButton({ shown, toggle }: { shown: boolean; toggle: () => void }) {
  const t = useT();
  const label = shown ? t("Hide value") : t("Reveal value");
  const Icon = shown ? EyeOff : Eye;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-7 shrink-0 text-muted-foreground"
      title={label}
      aria-label={label}
      onClick={toggle}
    >
      <Icon className="size-3.5" />
    </Button>
  );
}

export function CopyButton({
  value,
  label,
  children,
  className
}: {
  value: string;
  label: string;
  children?: ReactNode;
  className?: string;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      title={label}
      aria-label={label}
      className={className ?? "size-7 shrink-0 px-0 text-muted-foreground"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          toast.success(t("Copied to clipboard"));
        } catch {
          toast.error(t("Failed to copy to clipboard"));
        }
      }}
    >
      {copied ? <Check className="size-3.5 text-job-success" /> : <Copy className="size-3.5" />}
      {children}
    </Button>
  );
}

export type SecretAction = "view" | "edit" | "clone" | "migrate" | "delete";

function ActionMenu({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-fit min-w-40 p-1 [&_button]:flex [&_button]:h-8 [&_button]:w-full [&_button]:justify-start [&_button]:text-table [&_svg]:size-3.5"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("button")) setOpen(false);
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

export const SecretActions = memo(function SecretActions({
  secret,
  onAction,
  drawer = false
}: {
  secret: SecretSummary;
  onAction: (secret: SecretSummary, action: SecretAction) => void;
  drawer?: boolean;
}) {
  const t = useT();
  const segment = secretArnSegment(secret.arn);
  const [copying, setCopying] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const copySecret = async () => {
    setCopying(true);
    try {
      const { value } = await tauriClient.getSecretValue(secret.arn);
      if (!mounted.current) return;
      await navigator.clipboard.writeText(value);
      toast.success(t("Copied entire secret"));
    } catch (error) {
      toast.error(formatAppError(error, "Failed to copy secret value."));
    } finally {
      setCopying(false);
    }
  };
  const edit = (
    <Button
      size="sm"
      variant={drawer ? "default" : "ghost"}
      className="h-8 text-[13px]"
      onClick={() => onAction(secret, "edit")}
    >
      <Pencil className="size-3.5" />
      {t("Edit secret")}
    </Button>
  );
  const clone = (
    <Button
      size="sm"
      variant={drawer ? "outline" : "ghost"}
      className="h-8 text-[13px]"
      onClick={() => onAction(secret, "clone")}
    >
      <CopyPlus className="size-3.5" />
      {t("Clone")}
    </Button>
  );
  return (
    <div className="flex items-center gap-1.5">
      {drawer && (
        <>
          {edit}
          {clone}
        </>
      )}
      <div className="inline-flex items-center rounded-md border bg-card">
        <CopyButton
          value={segment}
          label={t("Copy last ARN segment")}
          className="h-7 gap-1.5 rounded-r-none px-2 text-xs"
        >
          {t("Copy")}
        </CopyButton>
        <ActionMenu
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="size-7 rounded-l-none border-l"
              title={t("Copy options")}
              aria-label={t("Copy options")}
            >
              <ChevronDown className="size-3.5" />
            </Button>
          }
        >
          <CopyButton label={t("Copy secret name")} value={secret.name} className="px-3">
            {t("Copy secret name")}
          </CopyButton>
          <CopyButton label={t("Copy last ARN segment")} value={segment} className="px-3">
            {t("Copy last ARN segment")}
          </CopyButton>
          <CopyButton label={t("Copy full ARN")} value={secret.arn} className="px-3">
            {t("Copy full ARN")}
          </CopyButton>
          <div className="my-1 border-t" />
          <Button variant="ghost" size="sm" disabled={copying} onClick={copySecret}>
            <Copy />
            {t("Copy entire secret")}
          </Button>
        </ActionMenu>
      </div>
      <ActionMenu
        trigger={
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            title={t("More actions")}
            aria-label={t("More actions for {name}", { name: secret.name })}
          >
            <Ellipsis className="size-4" />
          </Button>
        }
      >
        {!drawer && (
          <>
            <Button variant="ghost" size="sm" onClick={() => onAction(secret, "view")}>
              <Eye />
              {t("View details")}
            </Button>
            {edit}
            {clone}
            <div className="my-1 border-t" />
          </>
        )}
        <Button variant="ghost" size="sm" onClick={() => onAction(secret, "migrate")}>
          <Replace />
          {t("Migrate to a new name")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-job-failed"
          onClick={() => onAction(secret, "delete")}
        >
          <Trash2 />
          {t("Delete secret")}
        </Button>
      </ActionMenu>
    </div>
  );
});
