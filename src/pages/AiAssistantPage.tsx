import { useCallback, useState } from "react";
import { useT } from "@/i18n";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { RuleIntent } from "@/components/ai/chat/AnalysisActions";
import type { JobNavigation } from "@/components/ai/chat/JobContext";
import { ChatPanel } from "@/components/ai/chat/ChatPanel";
import { LlmSettingsPanel } from "@/components/ai/settings/LlmSettingsPanel";
import { McpServerPanel } from "@/components/ai/server/McpServerPanel";
import { McpAuditPanel } from "@/components/ai/server/McpAuditPanel";
import { RedactionPanel } from "@/components/ai/server/RedactionPanel";
import { RunbooksPanel } from "@/components/ai/runbooks/RunbooksPanel";

import { Settings2 } from "lucide-react";
import { ReplySettings } from "@/components/ai/settings/ReplySettings";
import { AssistantFormDialog } from "@/components/ai/chat/AssistantFormDialog";
import { useChatAssistants } from "@/hooks/useChat";
import type { ChatAssistant } from "@/types/domain";
import { Button } from "@/components/ui/button";

function AssistantSettings() {
  const { data } = useChatAssistants();
  const t = useT();
  const [selected, setSelected] = useState<ChatAssistant | null | undefined>();
  return (
    <div className="max-w-3xl rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between pb-3">
        <h2 className="text-sm font-semibold">{t("Manage assistants")}</h2>
        <Button size="sm" onClick={() => setSelected(null)}>
          {t("Add")}
        </Button>
      </div>
      {data?.map((a) => (
        <div key={a.id} className="flex h-11 items-center justify-between border-t text-sm">
          {a.builtIn ? t(a.name) : a.name}
          <Button variant="ghost" size="sm" onClick={() => setSelected(a)}>
            {t("Configure")}
          </Button>
        </div>
      ))}
      <AssistantFormDialog
        assistant={selected ?? null}
        open={selected !== undefined}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined);
        }}
      />
    </div>
  );
}

export function AiAssistantPage(nav: JobNavigation) {
  const t = useT();
  const [rule, setRule] = useState<RuleIntent>();
  const [tab, setTab] = useState("chat");
  const [section, setSection] = useState("providers");
  const [provider, setProvider] = useState<string | null>(null);
  const clear = useCallback(() => setProvider(null), []);
  const panels = [
    ["providers", t("Providers"), <LlmSettingsPanel preselectProviderId={provider} onPreselectHandled={clear} />],
    ["assistants", t("Manage assistants"), <AssistantSettings />],
    ["preferences", t("Reply preferences"), <ReplySettings />],
    ["redact", t("Redaction"), <RedactionPanel />],
    ["server", t("MCP Server"), <McpServerPanel />],
    ["audit", t("Audit"), <McpAuditPanel />]
  ] as const;
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        setRule(undefined);
        setTab(next);
      }}
      className="flex h-[calc(100vh-3rem)] min-h-0 min-w-0 flex-col gap-3 overflow-hidden"
    >
      <div className="flex items-center gap-5">
        <h1 className="text-xl font-bold tracking-tight">{t("AI Assistant")}</h1>
        <TabsList className="h-9 flex-1 justify-start bg-transparent p-0">
          <TabsTrigger value="chat" className="rounded-l-md bg-muted">
            {t("Chat")}
          </TabsTrigger>
          <TabsTrigger value="runbooks" className="rounded-r-md bg-muted">
            {t("Runbooks")}
          </TabsTrigger>
          <TabsTrigger value="settings" className="ml-auto gap-1.5 rounded-md border">
            <Settings2 className="size-4" />
            {t("AI settings")}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent
        forceMount
        value="chat"
        className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card data-[state=inactive]:hidden"
      >
        <ChatPanel
          {...nav}
          onRule={(intent) => {
            setRule(intent);
            setTab("runbooks");
          }}
          visible={tab === "chat"}
          onConfigureModels={(id) => {
            setProvider(id ?? null);
            setSection("providers");
            setTab("settings");
          }}
        />
      </TabsContent>
      <TabsContent value="runbooks" className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden">
        <RunbooksPanel initial={rule} />
      </TabsContent>
      <TabsContent value="settings" className="mt-0 min-h-0 flex-1">
        <Tabs orientation="vertical" value={section} onValueChange={setSection} className="flex h-full gap-4">
          <TabsList className="h-fit w-44 shrink-0 flex-col items-stretch gap-1 rounded-xl border bg-card p-2">
            {panels.map(([id, label]) => (
              <TabsTrigger
                key={id}
                value={id}
                className="h-9 justify-start rounded-md text-[13px] hover:bg-muted data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
              >
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          {panels.map(([id, , panel]) => (
            <TabsContent
              key={id}
              value={id}
              className="workspace-scroll mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
            >
              {panel}
            </TabsContent>
          ))}
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}
