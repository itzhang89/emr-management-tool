import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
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
import { ModelFormDialog } from "@/components/ai/settings/ModelFormDialog";
import { ModelTree } from "@/components/ai/settings/ModelTree";
import { ProviderCard } from "@/components/ai/settings/ProviderCard";
import { ProviderFormDialog } from "@/components/ai/settings/ProviderFormDialog";
import { ProviderList } from "@/components/ai/settings/ProviderList";
import { SyncModelsDialog } from "@/components/ai/settings/SyncModelsDialog";
import { useT } from "@/i18n";
import { useDiscardChanges } from "@/components/layout/DiscardChanges";
import { useWorkspaceDraft } from "@/components/layout/WorkspaceDraft";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { useDeleteLlmProvider, useLlmProviders, useSyncLlmModels } from "@/hooks/useLlmConfig";
import type { LlmModel, LlmModelCandidate, LlmProvider } from "@/types/domain";

/**
 * Provider → model, two levels: the provider list picks what the right column
 * configures, and that column holds the one address, the keys that open it, and
 * the models it offers.
 *
 * There is no endpoint level. A second address is a second provider — the
 * duplicate action copies everything but the key, which is the only thing that
 * actually differs between two accounts on one gateway.
 *
 * OpenAI, Anthropic, Gemini, and the domestic OpenAI-compatible gateways
 * (DeepSeek, Kimi, Zhipu AI, Qwen) are seeded as disabled presets, so the common
 * case is pasting a key into a row that already knows the right address.
 */
export function LlmSettingsPanel({
  onDirty,
  preselectProviderId,
  onPreselectHandled
}: {
  /** A provider the Chat tab wants selected (the one behind an errored reply). */
  onDirty?: (v: boolean) => void;
  preselectProviderId?: string | null;
  /** Called once the preselection is applied, so the parent can clear it. */
  onPreselectHandled?: () => void;
}) {
  const t = useT();
  const providers = useLlmProviders();
  const [dirty, setDirty] = useState(false);
  const [picker, pick] = useState(false);
  const { requestLeave, dialog } = useDiscardChanges();
  useWorkspaceDraft(dirty);
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);
  const deleteProvider = useDeleteLlmProvider();
  const syncModels = useSyncLlmModels();

  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [providerDialog, setProviderDialog] = useState<{ duplicateOf: LlmProvider | null } | null>(null);
  const [modelDialog, setModelDialog] = useState<{ model: LlmModel | null } | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [candidates, setCandidates] = useState<LlmModelCandidate[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<LlmProvider | null>(null);

  const providerList = providers.data ?? [];
  const selected = useMemo(
    () => providerList.find((provider) => provider.id === selectedProviderId) ?? providerList[0] ?? null,
    [providerList, selectedProviderId]
  );

  // Keep the selection pointing at a row that still exists after a delete.
  useEffect(() => {
    if (selected && selected.id !== selectedProviderId) {
      setSelectedProviderId(selected.id);
    }
  }, [selected, selectedProviderId]);

  // The Chat tab can ask to arrive with a specific provider selected (the one
  // behind an errored reply). Apply each distinct request once — cleared via
  // onPreselectHandled so the same provider can be requested again later.
  const appliedPreselectRef = useRef<string | null>(null);
  useEffect(() => {
    if (!preselectProviderId) {
      appliedPreselectRef.current = null;
      return;
    }
    if (appliedPreselectRef.current === preselectProviderId) return;
    if (!providerList.some((provider) => provider.id === preselectProviderId)) return;
    appliedPreselectRef.current = preselectProviderId;
    setSelectedProviderId(preselectProviderId);
    onPreselectHandled?.();
  }, [preselectProviderId, providerList, onPreselectHandled]);

  const startSync = () => {
    if (!selected) return;
    setCandidates([]);
    setSyncOpen(true);
    syncModels.mutate(selected.id, {
      onSuccess: setCandidates,
      onError: (error: Error) => {
        setSyncOpen(false);
        toast.error(error.message || "Could not fetch the model list. Add models manually instead.");
      }
    });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    deleteProvider.mutate(target.id, {
      onSuccess: () => {
        toast.success(t("{name} deleted", { name: target.name }));
        // Delete can be reached from any row in the list, not just the selected
        // provider — leave the selection alone unless it was the one removed.
        if (selected?.id === target.id) setSelectedProviderId(null);
        setDeleteTarget(null);
      },
      onError: (error: Error) => toast.error(error.message || "Failed to delete")
    });
  };

  if (providers.isError && !providers.data)
    return (
      <Button variant="outline" onClick={() => providers.refetch()}>
        {t("Retry")}
      </Button>
    );
  if (providers.isLoading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {t("Loading providers...")}
      </p>
    );
  }

  const providerPicker = (
    <ProviderList
      providers={providerList}
      selectedId={selected?.id ?? null}
      onSelect={(id) => {
        pick(false);
        if (id !== selected?.id) requestLeave(dirty, () => setSelectedProviderId(id));
      }}
      onAdd={() => {
        pick(false);
        setProviderDialog({ duplicateOf: null });
      }}
      onDuplicate={(provider) => {
        pick(false);
        setProviderDialog({ duplicateOf: provider });
      }}
      onDelete={(provider) => {
        pick(false);
        setDeleteTarget(provider);
      }}
    />
  );

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col gap-3 @[750px]:grid @[750px]:grid-cols-[220px_minmax(0,1fr)]">
        <div className="hidden min-h-0 flex-col rounded-xl border bg-card p-2 @[750px]:flex [&>div]:flex-1">
          {providerPicker}
        </div>
        <Popover open={picker} onOpenChange={pick}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="justify-between @[750px]:hidden"
              title={selected?.name}
              aria-label={selected ? t("Select provider ({name})", { name: selected.name }) : t("Providers")}>
              <span className="min-w-0 truncate">{selected?.name ?? t("Providers")}</span>
              <span aria-hidden>▾</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="flex h-96 w-60 flex-col p-2 [&>div]:flex-1">{providerPicker}</PopoverContent>
        </Popover>
        <div className="workspace-scroll min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto">
          {!selected ? (
            <p className="text-sm text-muted-foreground">
              {t("Add a provider to configure its API address and models.")}
            </p>
          ) : (
            <>
              <ProviderCard key={"connection-" + selected.id} onDirty={setDirty} provider={selected} />

              <ModelTree
                key={selected.id}
                models={selected.models}
                onAddModel={() => setModelDialog({ model: null })}
                onEditModel={(model) => setModelDialog({ model })}
                onSyncModels={startSync}
                canSync={!dirty && selected.apiKeys.length > 0 && selected.baseUrl.length > 0}
                syncing={syncModels.isPending}
              />
            </>
          )}
        </div>
      </div>

      <ProviderFormDialog
        duplicateOf={providerDialog?.duplicateOf ?? null}
        open={providerDialog !== null}
        onOpenChange={(open) => !open && setProviderDialog(null)}
        onCreated={(id) => requestLeave(dirty, () => setSelectedProviderId(id))}
      />

      {selected && (
        <>
          <ModelFormDialog
            providerId={selected.id}
            model={modelDialog?.model ?? null}
            open={modelDialog !== null}
            onOpenChange={(open) => !open && setModelDialog(null)}
          />
          <SyncModelsDialog
            providerId={selected.id}
            candidates={candidates}
            loading={syncModels.isPending}
            open={syncOpen}
            onOpenChange={setSyncOpen}
          />
        </>
      )}

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Delete provider?")}</DialogTitle>
            <DialogDescription>
              {t("This removes")} <span className="font-medium text-foreground">{deleteTarget?.name}</span>
              {t(", its models, and its stored API keys from this app. This cannot be undone.")}
              {deleteTarget?.builtIn ? ` ${t("A deleted preset is not restored on the next start.")}` : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button type="button" variant="destructive" disabled={deleteProvider.isPending} onClick={confirmDelete}>
              {t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {dialog}
    </div>
  );
}
