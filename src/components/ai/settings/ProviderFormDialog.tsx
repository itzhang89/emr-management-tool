import { useEffect, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCreateLlmProvider, useDuplicateLlmProvider } from "@/hooks/useLlmConfig";
import { useT } from "@/i18n";
import { defaultBaseUrl, LLM_PROTOCOLS } from "@/services/llmProtocols";
import type { LlmProtocol, LlmProvider } from "@/types/domain";

/**
 * Adds a provider, or duplicates one under a new name.
 *
 * Duplicating is the fast path for a second account on the same gateway: the copy
 * keeps the protocol, address, header names, and model list, and needs only its
 * own key. So when duplicating there is nothing to ask but the name.
 */
export function ProviderFormDialog({
  duplicateOf,
  open,
  onOpenChange,
  onCreated
}: {
  /** When set, the dialog duplicates this provider instead of creating a blank one. */
  duplicateOf?: LlmProvider | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (providerId: string) => void;
}) {
  const t = useT();
  const createProvider = useCreateLlmProvider();
  const duplicateProvider = useDuplicateLlmProvider();
  const [name, setName] = useState("");
  const [protocol, setProtocol] = useState<LlmProtocol>("openai");
  const [address, setAddress] = useState<string>();
  const duplicating = duplicateOf != null;

  useEffect(() => {
    if (!open) return;
    // A copy suggests a name derived from its source, so the user only has to
    // amend it.
    setName(duplicateOf ? `${duplicateOf.name} copy` : "");
    setAddress(undefined);
    setProtocol(duplicateOf?.protocol ?? "openai");
  }, [open, duplicateOf]);

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Enter a name for this provider.");
      return;
    }

    const handlers = {
      onSuccess: (providerId: string) => {
        toast.success(t("{name} added", { name: trimmed }));
        onOpenChange(false);
        onCreated(providerId);
      },
      onError: (error: Error) => toast.error(error.message || "Failed to add the provider")
    };

    if (duplicateOf) {
      duplicateProvider.mutate({ id: duplicateOf.id, name: trimmed }, handlers);
      return;
    }
    createProvider.mutate(
      { name: trimmed, protocol, ...(address !== undefined ? { baseUrl: address.trim() } : {}) },
      handlers
    );
  };

  const pending = createProvider.isPending || duplicateProvider.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{duplicating ? t("Duplicate provider") : t("Add provider")}</DialogTitle>
          <DialogDescription>
            {duplicating
              ? t(
                  "The copy keeps the protocol, address, custom header names, and models. It gets no API key — add its own."
                )
              : t("Name it whatever you call it, then fill in its address and key.")}
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="provider-name">{t("Name")}</Label>
            <Input
              id="provider-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="agentrouter"
              autoFocus
            />
          </div>

          {!duplicating && (
            <div className="space-y-2">
              <Label htmlFor="provider-protocol">{t("Protocol")}</Label>
              <Select value={protocol} onValueChange={(value) => setProtocol(value as LlmProtocol)}>
                <SelectTrigger id="provider-protocol">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LLM_PROTOCOLS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Label htmlFor="new-provider-url">{t("API address")}</Label>
              <Input
                className="font-mono text-xs"
                id="new-provider-url"
                value={address ?? defaultBaseUrl(protocol)}
                onChange={(e) => setAddress(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {t(LLM_PROTOCOLS.find((option) => option.value === protocol)?.hint ?? "")}
              </p>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("Adding...") : duplicating ? t("Duplicate") : t("Add provider")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
