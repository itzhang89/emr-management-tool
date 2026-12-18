import { agentId, agentNames, agents, parseAgent, useLocalAgents } from "@/hooks/useLocalAgent";
import { AgentControls } from "./EnginePicker";
import { useState } from "react";
import { toast } from "sonner";
import { Copy, Maximize2, Minimize2 } from "lucide-react";
import { useT, useLocale } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useDiscardChanges } from "@/components/layout/DiscardChanges";
import { Choice, Confirm } from "../Controls";
import { useAiPreferences, type ReplyLanguage } from "@/services/aiPreferences";
import { useCreateChatAssistant, useUpdateChatAssistant } from "@/hooks/useChat";
import { tauriClient } from "@/services/tauriClient";
import { isImeComposing, formatModShortcut } from "@/lib/keyboardShortcut";
import { cn } from "@/lib/utils";
import type { ChatAssistant } from "@/types/domain";
import { ToolPermissions } from "./ToolPermissions";
import { ACCENT_NAMES, accentClasses } from "./accents";
import { ModelSelect, useModelOptions } from "./ModelSelect";

type Props = {
  assistant: ChatAssistant | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  duplicate?: boolean;
};
export function AssistantFormDialog(props: Props) {
  return props.open ? <Editor key={props.assistant?.id} {...props} /> : null;
}
function Editor({ assistant: a, onOpenChange, duplicate }: Props) {
  const t = useT(),
    locale = useLocale();
  const create = useCreateChatAssistant(),
    update = useUpdateChatAssistant();
  const pending = create.isPending || update.isPending;
  const models = useModelOptions();
  const status = useLocalAgents();
  const prefs = useAiPreferences();
  const { requestLeave, dialog } = useDiscardChanges();
  const [expanded, expand] = useState(false),
    [reset, setReset] = useState(false);
  const [initial] = useState(() => ({
    name: (a?.builtIn ? t(a.name) : (a?.name ?? "")) + (duplicate ? " " + t("Copy") : ""),
    prompt: a?.systemPrompt ?? "",
    accent: a?.accent ?? "blue",
    model: a?.defaultModelId ?? "",
    language: a?.matchQuestionLanguage === false ? "instructions" : (a && prefs.overrides[a.id]) || "default",
    tools: a?.enabledTools ?? null
  }));
  const [v, set] = useState(initial);
  const selected = parseAgent(v.model);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const cancel = () => !pending && requestLeave(dirty, () => onOpenChange(false));
  const languages = {
    zh: "简体中文",
    en: "English",
    app: t("Follow app ({locale})", { locale: locale === "zh" ? "简体中文" : "English" }),
    question: t("Reply in the question's language")
  };
  async function save() {
    if (pending) return;
    if (!v.name.trim()) return toast.error(t("Enter an assistant name"));
    if (v.tools?.length === 0) return toast.error(t("Select at least one tool"));
    try {
      const input = {
        name: a?.builtIn && !duplicate && v.name === initial.name ? a.name : v.name.trim(),
        systemPrompt: v.prompt,
        accent: v.accent,
        matchQuestionLanguage: v.language !== "instructions"
      };
      let id: string;
      if (a && !duplicate) {
        await update.mutateAsync({ ...input, id: a.id, defaultModelId: v.model, enabledTools: v.tools });
        id = a.id;
      } else
        id = await create.mutateAsync({
          ...input,
          defaultModelId: v.model || undefined,
          enabledTools: v.tools ?? undefined
        });
      useAiPreferences.setState((p) => ({
        overrides: {
          ...p.overrides,
          [id]: v.language === "default" || v.language === "instructions" ? undefined : (v.language as ReplyLanguage)
        }
      }));
      toast.success(t("{name} saved", { name: v.name }));
      onOpenChange(false);
    } catch (e) {
      toast.error(String(e));
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        aria-describedby={undefined}
        className={cn(
          "flex h-[610px] max-h-[88vh] max-w-[760px] flex-col gap-3 rounded-xl p-5",
          expanded && "h-[88vh] max-w-[90vw]"
        )}
        onKeyDown={(e) => {
          if (reset || dialog || !e.currentTarget.contains(e.target as Node)) return;
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && !isImeComposing(e)) {
            e.preventDefault();
            void save();
          }
        }}
      >
        <DialogTitle className="truncate pr-8 text-base">
          {a && !duplicate ? t("Configure {name}", { name: initial.name }) : t("Add assistant")}
        </DialogTitle>
        <Tabs defaultValue="basic" className="flex min-h-0 flex-1 flex-col gap-3">
          <TabsList className={cn("h-8 self-start", expanded && "hidden")}>
            <TabsTrigger value="basic">{t("Basics")}</TabsTrigger>
            <TabsTrigger value="tools">{t("Tool permissions")}</TabsTrigger>
          </TabsList>
          <TabsContent value="basic" className="mt-0 flex min-h-0 flex-1 flex-col gap-3 text-[13px]">
            {!expanded && (
              <div className="grid grid-cols-2 gap-x-5 gap-y-3">
                <label className="grid gap-1">
                  {t("Name")}
                  <Input value={v.name} className="h-8" onChange={(e) => set({ ...v, name: e.target.value })} />
                </label>
                <div className="grid gap-1">
                  {t("Avatar colour")}
                  <div className="flex items-center gap-2">
                    {ACCENT_NAMES.map((c) => (
                      <button
                        key={c}
                        aria-label={t("Use the {colour} avatar colour", { colour: c })}
                        aria-pressed={c === v.accent}
                        onClick={() => set({ ...v, accent: c })}
                        className={cn(
                          "size-7 rounded-full",
                          accentClasses(c),
                          c === v.accent && "ring-2 ring-primary ring-offset-1"
                        )}
                      />
                    ))}
                  </div>
                </div>
                <div className="grid min-w-0 gap-1">
                  {t("Default model")}
                  <ModelSelect
                    className="h-8 w-full"
                    value={selected ? agentId(selected.kind) : v.model || "inherit"}
                    onChange={(id) => set({ ...v, model: id === "inherit" ? "" : id })}
                    options={[
                      {
                        id: "inherit",
                        providerName: t("Default"),
                        series: "",
                        modelId: t("Use the globally-default model"),
                        isDefault: false
                      },
                      ...models,
                      ...agents
                        .filter((kind) => status[kind].ready || selected?.kind === kind)
                        .map((kind) => ({
                          id: agentId(kind),
                          providerName: t("Local agents"),
                          series: "",
                          modelId: status[kind].ready ? agentNames[kind] : agentNames[kind] + " · " + t("Unavailable"),
                          isDefault: false
                        })),
                      ...(v.model && !selected && !models.some((m) => m.id === v.model)
                        ? [
                            {
                              id: v.model,
                              providerName: t("Unavailable"),
                              series: "",
                              modelId: v.model,
                              isDefault: false
                            }
                          ]
                        : [])
                    ]}
                  />
                  {selected && <AgentControls value={v.model} onChange={(model) => set({ ...v, model })} />}
                </div>
                <div className="grid content-start gap-1">
                  {t("Reply language")}
                  <Choice
                    label={t("Reply language")}
                    value={v.language}
                    options={{
                      default: t("Use default") + " · " + languages[prefs.language],
                      ...languages,
                      instructions: t("Use instructions")
                    }}
                    onChange={(language) => set({ ...v, language })}
                  />
                </div>
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col gap-1">
              <div className="flex items-center gap-1">
                <label htmlFor="prompt" className="mr-auto">
                  {t("Instructions")}
                </label>
                {a?.builtIn && (
                  <Button size="sm" className="h-8 text-[13px]" variant="ghost" onClick={() => setReset(true)}>
                    {t("Reset to defaults")}
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label={t("Copy")}
                  onClick={() =>
                    navigator.clipboard.writeText(v.prompt).then(
                      () => toast.success(t("Copied to clipboard")),
                      () => toast.error(t("Copy failed"))
                    )
                  }
                >
                  <Copy className="size-4 shrink-0 stroke-[1.75]" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label={expanded ? t("Collapse") : t("Expand")}
                  onClick={() => expand(!expanded)}
                >
                  {expanded ? (
                    <Minimize2 className="size-4 shrink-0 stroke-[1.75]" />
                  ) : (
                    <Maximize2 className="size-4 shrink-0 stroke-[1.75]" />
                  )}
                </Button>
              </div>
              <Textarea
                id="prompt"
                value={v.prompt}
                onChange={(e) => set({ ...v, prompt: e.target.value })}
                className="workspace-scroll min-h-0 flex-1 resize-none text-[13px] leading-5"
              />
            </div>
          </TabsContent>
          <TabsContent className="mt-0 flex min-h-0 flex-1 flex-col" value="tools">
            {selected && (
              <p className="mb-2 text-xs text-muted-foreground">
                {t(
                  "Local agents can use authorized job diagnosis, rule matching and workspace tools."
                )}
              </p>
            )}
            <ToolPermissions value={v.tools} onChange={(tools) => set({ ...v, tools })} />
          </TabsContent>
        </Tabs>
        <DialogFooter className="items-center border-t pt-3">
          <span className="mr-auto text-xs text-muted-foreground">
            {dirty && t("Unsaved changes") + " · "}
            {formatModShortcut("S")} {t("Save")} · Esc {t("Cancel")}
          </span>
          <Button size="sm" className="h-8 text-[13px]" variant="outline" disabled={pending} onClick={cancel}>
            {t("Cancel")}
          </Button>
          <Button size="sm" className="h-8 text-[13px]" disabled={pending} onClick={save}>
            {a && !duplicate ? t("Save") : t("Add assistant")}
          </Button>
        </DialogFooter>
        {dialog}
        {reset && a && (
          <Confirm
            title={t("Reset to defaults")}
            description={t("Replace only the current instructions?")}
            action={t("Reset to defaults")}
            onClose={() => setReset(false)}
            onConfirm={async () => {
              try {
                const prompt = await tauriClient.defaultChatInstructions(a.id);
                if (prompt) set((prev) => ({ ...prev, prompt }));
              } catch (e) {
                toast.error(String(e));
              }
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
