import { useSessionStore } from "@/stores/sessionStore";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ChatPanel } from "./ChatPanel";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ChatAssistant, ChatMessage, ChatSession, LlmProvider } from "@/types/domain";

const listChatAssistants = vi.fn();
const listChatSessions = vi.fn();
const listChatMessages = vi.fn();
const listLlmProviders = vi.fn();
const createChatSession = vi.fn();
const updateChatSession = vi.fn();
const deleteChatSession = vi.fn();
const deleteChatAssistant = vi.fn();
const localAgentStatus = vi.fn();
const chatSend = vi.fn();
const chatCancel = vi.fn();
const regenerateChatMessage = vi.fn();
const updateChatMessage = vi.fn();
const clearChatContext = vi.fn();
const listWorkspaces = vi.fn();
const selectWorkspaces = vi.fn();

vi.mock("@/services/tauriClient", () => ({
  tauriClient: {
    workspaces: (...args: unknown[]) => listWorkspaces(...args),
    selectWorkspaces: (...args: unknown[]) => selectWorkspaces(...args),
    localAgentStatus: (kind: string) => localAgentStatus(kind),
    listChatAssistants: () => listChatAssistants(),
    listChatSessions: () => listChatSessions(),
    listChatMessages: (id: string) => listChatMessages(id),
    listLlmProviders: () => listLlmProviders(),
    createChatSession: (request: unknown) => createChatSession(request),
    updateChatSession: (request: unknown) => updateChatSession(request),
    deleteChatSession: (id: string) => deleteChatSession(id),
    deleteChatAssistant: (id: string) => deleteChatAssistant(id),
    createChatAssistant: vi.fn(),
    ensureDbhubChatAssistant: vi.fn(),
    updateChatAssistant: vi.fn(),
    deleteAllChatSessions: vi.fn(),
    chatSend: (sessionId: string, text: string) => chatSend(sessionId, text),
    chatCancel: (sessionId: string) => chatCancel(sessionId),
    regenerateChatMessage: (sessionId: string, messageId: string, modelId?: string) =>
      regenerateChatMessage(sessionId, messageId, modelId),
    updateChatMessage: (sessionId: string, messageId: string, content: string) =>
      updateChatMessage(sessionId, messageId, content),
    clearChatContext: (sessionId: string) => clearChatContext(sessionId)
  }
}));

// The stream binding needs the Tauri runtime; these tests cover the panel's
// rendering and command wiring, so the handlers are captured and fired directly.
let streamHandlers: import("@/services/chatStream").ChatStreamHandlers | null = null;
vi.mock("@/services/chatStream", async () => {
  const actual = await vi.importActual<typeof import("@/services/chatStream")>(
    "@/services/chatStream"
  );
  return {
    ...actual,
    bindChatStreamEvents: async (handlers: import("@/services/chatStream").ChatStreamHandlers) => {
      streamHandlers = handlers;
      return () => {};
    }
  };
});

function assistant(overrides: Partial<ChatAssistant> = {}): ChatAssistant {
  return {
    id: "a1",
    name: "EMR failure analysis",
    systemPrompt: "analyse failures",
    defaultModelId: null,
    enabledTools: null,
    accent: "blue",
    matchQuestionLanguage: true,
    sortOrder: 0,
    builtIn: true,
    createdAt: "2026-08-29T00:00:00Z",
    updatedAt: "2026-08-29T00:00:00Z",
    ...overrides
  };
}

function session(overrides: Partial<ChatSession> = {}): ChatSession {
  return {
    id: "s1",
    assistantId: "a1",
    title: "job-abc analysis",
    modelId: null,
    createdAt: "2026-08-29T00:00:00Z",
    updatedAt: "2026-08-29T00:00:00Z",
    messageCount: 0,
    ...overrides
  };
}

function provider(): LlmProvider {
  return {
    id: "p1",
    name: "agentrouter",
    protocol: "openai",
    baseUrl: "https://gw.example/v1",
    enabled: true,
    builtIn: false,
    headerNames: [],
    sortOrder: 0,
    createdAt: "2026-08-29T00:00:00Z",
    updatedAt: "2026-08-29T00:00:00Z",
    apiKeys: [
      {
        id: "k1",
        providerId: "p1",
        label: null,
        masked: "sk-••••abcd",
        status: "healthy",
        statusMessage: null,
        checkedAt: null,
        sortOrder: 0,
        createdAt: "2026-08-29T00:00:00Z"
      }
    ],
    models: [
      {
        id: "m1",
        providerId: "p1",
        modelId: "claude-opus-4-8",
        series: "claude-opus",
        displayName: null,
        modelType: "chat",
        capabilities: {
          reasoning: false,
          toolCalling: true,
          text: true,
          vision: false,
          audio: false,
          video: false
        },
        isDefault: true,
        contextWindow: null,
        maxInputTokens: null,
        maxOutputTokens: null,
        createdAt: "2026-08-29T00:00:00Z"
      }
    ]
  };
}

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "msg1",
    sessionId: "s1",
    seq: 0,
    role: "user",
    content: "why did it fail?",
    toolCalls: [],
    modelId: null,
    durationMs: null,
    error: null,
    createdAt: "2026-08-29T00:00:00Z",
    ...overrides
  };
}

function renderPanel(onConfigureModels = vi.fn(), account?:{id:string; region:string}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ChatPanel account={account} onConfigureModels={onConfigureModels} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  return onConfigureModels;
}

describe("ChatPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listWorkspaces.mockResolvedValue([]);
    selectWorkspaces.mockResolvedValue(undefined);
    localAgentStatus.mockResolvedValue({enabled:false});
    streamHandlers = null;
    listChatAssistants.mockResolvedValue([assistant()]);
    listChatSessions.mockResolvedValue([session()]);
    listChatMessages.mockResolvedValue([]);
    listLlmProviders.mockResolvedValue([provider()]);
  });

  it("uses the EMR assistant's Codex default without a provider key", async () => {
    const job = {accountId:"prod", region:"us-east-1", jobId:"job-123", virtualClusterId:"vc", jobName:"etl", createdAt:"2026-12-01"};
    const modelId = "agent:codex:test:medium";
    listLlmProviders.mockResolvedValue([]);
    localAgentStatus.mockResolvedValue({enabled:true,authenticated:true,models:[{id:"test",efforts:["medium"]}]});
    listChatAssistants.mockResolvedValue([assistant({id:"emr-failure-analysis",defaultModelId:modelId})]);
    listChatSessions.mockResolvedValue([]);
    createChatSession.mockImplementationOnce(async () => {
      listChatSessions.mockResolvedValue([session({job,assistantId:"emr-failure-analysis",modelId})]);
      return "s1";
    });
    useSessionStore.getState().setPendingAiAnalyze(job);
    renderPanel(vi.fn(),{id:job.accountId,region:job.region});
    await waitFor(() => expect(chatSend).toHaveBeenCalledWith("s1",expect.stringContaining("job-123")));
    expect(createChatSession).toHaveBeenCalledWith(expect.objectContaining({job,modelId}));
    expect(screen.getByRole("combobox",{name:"Reasoning effort"})).toHaveTextContent("medium");
    expect(screen.getByRole("button",{name:/Engine · Codex CLI/})).toBeInTheDocument();
  });

  it("resumes pending job analysis when conversation loading succeeds on retry", async () => {
    const job = {
      accountId: "prod", region: "us-east-1", jobId: "job-retry", virtualClusterId: "vc",
      jobName: "etl", createdAt: "2026-12-01"
    };
    listChatAssistants.mockResolvedValue([assistant({ id: "emr-failure-analysis" })]);
    listChatSessions.mockResolvedValue([]).mockRejectedValueOnce(
      new Error("no such column: e.requested")
    );
    createChatSession.mockImplementationOnce(async () => {
      listChatSessions.mockResolvedValue([session({ job, assistantId: "emr-failure-analysis", modelId: "m1" })]);
      return "s1";
    });
    useSessionStore.getState().setPendingAiAnalyze(job);
    renderPanel(vi.fn(), { id: job.accountId, region: job.region });

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load conversations.");
    expect(createChatSession).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(chatSend).toHaveBeenCalledWith("s1", expect.stringContaining(job.jobId)));
    expect(createChatSession).toHaveBeenCalledTimes(1);
  });

  it("starts with Claude Code when only that CLI is ready", async () => {
    listLlmProviders.mockResolvedValue([]);
    localAgentStatus.mockImplementation(async (kind) => ({
      enabled: kind === "claude", authenticated: kind === "claude", models: []
    }));
    listChatAssistants.mockResolvedValue([assistant({ id: "emr-failure-analysis" })]);
    const user = userEvent.setup();
    renderPanel();
    await screen.findByRole("button", {name: "Engine · Claude Code"});
    await user.type(screen.getByLabelText("Message"), "hello{Enter}");
    await waitFor(() => expect(createChatSession).toHaveBeenCalledWith({
      assistantId: "emr-failure-analysis", modelId: "agent:claude::"
    }));
  });

  it("does not silently switch a disabled Codex conversation to an API model", async () => {
    listChatSessions.mockResolvedValue([session({ modelId: "agent:codex::" })]);
    renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    expect(screen.getByLabelText("Message")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Agent settings" })).toBeEnabled();
    expect(chatSend).not.toHaveBeenCalled();
  });

  it("opens a stored run from history without another send or context reset",async()=>{
    const job={accountId:"prod",region:"us-east-1",jobId:"job-123",virtualClusterId:"vc",jobName:"etl",createdAt:"2026-12-01"};
    listChatAssistants.mockResolvedValue([assistant({id:"emr-failure-analysis"})]);
    listChatSessions.mockResolvedValue([session({job,assistantId:"emr-failure-analysis",messageCount:2})]);
    listChatMessages.mockResolvedValue([message({role:"assistant",content:"Stored analysis"})]);
    useSessionStore.getState().setPendingAiAnalyze(job);
    renderPanel(vi.fn(),{id:job.accountId,region:job.region});
    expect(await screen.findByText("Stored analysis")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Analyzed runs" })).not.toBeInTheDocument();
    expect(chatSend).not.toHaveBeenCalled();
    expect(clearChatContext).not.toHaveBeenCalled();
  });

  it("lists assistants with their conversations indented beneath", async () => {
    renderPanel();

    expect(await screen.findByText("EMR failure analysis")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "job-abc analysis" })).toBeInTheDocument();
  });

  it("warns about outbound data and links to setup when no model is configured", async () => {
    const onConfigure = vi.fn();
    listLlmProviders.mockResolvedValue([]);
    renderPanel(onConfigure);

    // This app sent nothing anywhere except AWS before Chat; the empty state has
    // to say so rather than just reporting a missing config.
    expect(await screen.findByText(/sent nothing anywhere except AWS/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Configure a provider" }));
    expect(onConfigure).toHaveBeenCalled();
  });

  it("cannot send until a conversation is selected", async () => {
    renderPanel();

    const input = await screen.findByLabelText("Message");
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute("placeholder", expect.stringContaining("Select or create"));
  });

  it("sends a message for the selected conversation", async () => {
    const user = userEvent.setup();
    chatSend.mockResolvedValue("msg-assistant");
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    await user.type(screen.getByLabelText("Message"), "why did job-abc fail?");
    await user.click(screen.getByRole("button", { name: /^Send$/ }));

    await waitFor(() => expect(chatSend).toHaveBeenCalledWith("s1", "why did job-abc fail?"));
  });

  it("sends on Enter and keeps Shift+Enter for a line break", async () => {
    const user = userEvent.setup();
    chatSend.mockResolvedValue("msg-assistant");
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    const input = screen.getByLabelText("Message");

    await user.type(input, "first line{Shift>}{Enter}{/Shift}second line");
    expect(chatSend).not.toHaveBeenCalled();

    await user.type(input, "{Enter}");
    await waitFor(() =>
      expect(chatSend).toHaveBeenCalledWith("s1", "first line\nsecond line")
    );
  });

  it("clears context without deleting the visible history", async () => {
    const user = userEvent.setup();
    clearChatContext.mockResolvedValue(true);
    listChatMessages.mockResolvedValue([message()]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    await user.click(screen.getByRole("button", { name: /clear context/i }));

    await waitFor(() => expect(clearChatContext).toHaveBeenCalledWith("s1"));
    // The message is still on screen — clearing context is not a deletion.
    expect(screen.getByText("why did it fail?")).toBeInTheDocument();
  });

  it("renders a stored tool call as an expandable step", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message(),
      message({
        id: "msg2",
        seq: 1,
        role: "assistant",
        content: "the driver ran out of memory",
        modelId: "claude-opus-4-8",
        durationMs: 1800,
        toolCalls: [
          {
            callId: "c1",
            tool: "analyze_job_failure",
            args: { jobId: "abc" },
            result: { state: "FAILED" },
            error: null,
            durationMs: 1200
          }
        ]
      })
    ]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));

    expect(await screen.findByText("the driver ran out of memory")).toBeInTheDocument();
    const step = screen.getByRole("button", { name: /analyze_job_failure/ });
    expect(step).toBeInTheDocument();

    // Collapsed by default; expanding reveals the arguments and result so the
    // user can check what the model actually read.
    await user.click(step);
    expect(screen.getByText(/"jobId"/)).toBeInTheDocument();
    expect(screen.getByText(/"FAILED"/)).toBeInTheDocument();
  });

  it("shows a context reset as a divider rather than hiding earlier messages", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message({ content: "first question" }),
      message({ id: "msg2", seq: 1, role: "context_reset", content: null }),
      message({ id: "msg3", seq: 2, content: "second question" })
    ]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));

    expect(await screen.findByText("first question")).toBeInTheDocument();
    expect(screen.getByText(/context cleared/i)).toBeInTheDocument();
    expect(screen.getByText("second question")).toBeInTheDocument();
  });

  it("hides unfinished assistants and their history without deleting any session", async () => {
    listChatAssistants.mockResolvedValue([
      assistant(),
      assistant({ id: "etl-daily-patrol", name: "Patrol" }),
      assistant({ id: "source-yb-reconcile", name: "Reconcile" }),
      assistant({ id: "dbhub-1", name: "DB · yellowbrick" }),
      assistant({ id: "dbhub-2", name: "DB · bigdata_etl" }),
      assistant({ id: "dbhub-3", name: "DB · other" })
    ]);
    listChatSessions.mockResolvedValue([session({ assistantId: "etl-daily-patrol" })]);
    renderPanel();
    await screen.findByText("DB · other");
    expect(screen.queryByText(/Patrol|Reconcile|yellowbrick|bigdata_etl|job-abc analysis/)).toBeNull();
    expect(deleteChatSession).not.toHaveBeenCalled();
  });

  it("offers setup before creating an empty conversation without an engine", async () => {
    listLlmProviders.mockResolvedValue([]);
    const configure = renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: /new conversation with EMR failure analysis/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Agent settings")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByText("Configure a provider"));
    expect(configure).toHaveBeenCalled();
    expect(createChatSession).not.toHaveBeenCalled();
  });

  it("starts a new conversation for an assistant", async () => {
    const user = userEvent.setup();
    createChatSession.mockResolvedValue("s2");
    renderPanel();

    await user.click(
      await screen.findByRole("button", { name: /new conversation with EMR failure analysis/i })
    );

    await waitFor(() => expect(createChatSession).toHaveBeenCalledWith({ assistantId: "a1", modelId: "m1" }));
  });

  it("offers no delete action for the built-in assistant", async () => {
    const user = userEvent.setup();
    renderPanel();
    const actions = await screen.findByRole("button", { name: "More actions for EMR failure analysis" });
    actions.focus();
    await user.keyboard("{Enter}");

    expect(screen.queryByRole("button", { name: "Delete assistant" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Configure assistant" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("combobox", { name: "Model" })).toHaveTextContent("None");
    const language = dialog.getByRole("combobox", { name: "Reply language" });
    expect(language).toHaveTextContent("Follow app");
    await user.click(language);
    expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual([
      "简体中文", "English", "Follow app", "Reply in the question's language", "Use instructions"
    ]);
  });

  it("warns that deleting a conversation removes stored log excerpts", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.hover(await screen.findByRole("button", { name: "job-abc analysis" }));
    expect(screen.queryByRole("button", { name: "More actions for job-abc analysis" })).not.toBeInTheDocument();
    const deleteButton = screen.getByRole("button", { name: "Delete conversation job-abc analysis" });
    deleteButton.focus();
    await user.keyboard("{Enter}");

    expect(screen.getByRole("heading", { name: /delete conversation\?/i })).toBeInTheDocument();
    expect(screen.getByText(/log excerpts/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteChatSession).toHaveBeenCalledWith("s1"));
  });

  it("groups jobs by name and shows each scoped conversation with its recorded model in the time picker", async () => {
    vi.setSystemTime(new Date("2026-12-16T16:00:00"));
    onTestFinished(() => { vi.useRealTimers(); });
    const user = userEvent.setup();
    const job = {
      accountId: "prod", region: "eu-west-1", jobId: "run-new", virtualClusterId: "vc",
      jobName: "pipeline_20261202", createdAt: "2026-12-02", accountName: "Production", virtualClusterName: "Analytics"
    };
    const latest = session({
      id: "latest", job, analyzedAt: "2026-12-16T10:00:00",
      modelId: "agent:codex::", lastModel: "agent:claude:sonnet:", actual: "deepseek-demo"
    });
    const earlier = session({
      id: "earlier", job: { ...job, jobId: "run-old", jobName: "pipeline_20261201", createdAt: "2026-12-01" },
      analyzedAt: "2026-12-15T12:30:00", lastModel: "gpt-test", engine: "API test"
    });
    listChatSessions.mockResolvedValue([
      latest,
      earlier,
      session({
        id: "this-year", job: { ...job, jobId: "run-this-year" },
        analyzedAt: "2026-12-05T14:32:00", lastModel: "agent:codex:gpt-5.4:", actual: "GPT-5.4"
      }),
      session({
        id: "last-year", job: { ...job, jobId: "run-last-year" },
        analyzedAt: "2025-12-16T14:32:00", lastModel: "gpt-test", engine: "API test"
      }),
      session({ id: "other", title: "Account B", job: { ...job, accountId: "b" } }),
      session({ id: "plain", title: "Manual chat" })
    ]);
    renderPanel(vi.fn(), { id: job.accountId, region: job.region });

    const group = await screen.findByRole("button", { name: "pipeline" });
    expect(screen.getAllByRole("button", { name: "pipeline" })).toHaveLength(1);
    expect(group).toHaveTextContent("10:00");
    expect(group).not.toHaveTextContent("run-new");
    expect(group).not.toHaveTextContent("Claude Code");
    expect(screen.queryByText("Account B")).not.toBeInTheDocument();
    await user.click(group);

    expect(screen.getByText("Production · Analytics")).toBeInTheDocument();
    expect(screen.getByText("run-new")).toBeInTheDocument();
    const picker = screen.getByRole("combobox", { name: "Analyzed runs" });
    await user.click(picker);
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "10:00 Claude Code / deepseek-demo",
      "Yesterday 12:30 API test / gpt-test",
      "12/05 14:32 Codex / GPT-5.4",
      "2025/12/16 API test / gpt-test"
    ]);
    expect(options.map((option) => option.title)).toEqual(["run-new", "run-old", "run-this-year", "run-last-year"]);
    await waitFor(() => expect(options[0]).toHaveFocus());
    await user.keyboard("{ArrowDown}{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByText("run-new")).toBeInTheDocument();
    expect(document.body).toHaveFocus();
    act(() => picker.focus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getAllByRole("option")[0]).toHaveFocus());
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(listChatMessages).toHaveBeenCalledWith("earlier"));
    expect(screen.getByText("run-old")).toBeInTheDocument();

    await user.hover(screen.getByRole("button", { name: "pipeline" }));
    const deleteButton = screen.getByRole("button", { name: "Delete conversation pipeline" });
    deleteButton.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog")).toHaveTextContent("pipeline · run-old");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Job actions" }));
    await user.click(screen.getByRole("button", { name: "Delete conversation" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("pipeline · run-old");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteChatSession).toHaveBeenCalledExactlyOnceWith("earlier"));
    expect(await screen.findByText("run-new")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox"), "deepseek");
    expect(screen.getByRole("button", { name: "pipeline" })).toBeInTheDocument();
    expect(screen.queryByText("Manual chat")).not.toBeInTheDocument();
  });

  it("creates a conversation only on send and preserves the source workspace selection", async () => {
    const user = userEvent.setup();
    const account = { id: "qa", region: "eu-central-1" };
    const job = {
      accountId: account.id, region: account.region, jobId: "run-1",
      virtualClusterId: "vc", jobName: "etl", createdAt: "2026-12-16"
    };
    const current = session({ job, messageCount: 1, workspaceIds: ["disabled"] });
    listChatSessions.mockResolvedValue([current]);
    listChatMessages.mockResolvedValue([message()]);
    listWorkspaces.mockResolvedValue([
      { id: "disabled", root: "/inactive", config: { enabled: false } },
      { id: "new", root: "/new", config: { enabled: true, name: "New" } }
    ]);
    localAgentStatus.mockResolvedValue({ enabled: true, authenticated: true, models: [] });
    createChatSession.mockImplementationOnce(async () => {
      listChatSessions.mockResolvedValue([current, session({ id: "next", job, modelId: "agent:codex::" })]);
      return "next";
    });
    renderPanel(vi.fn(), account);
    await user.click(await screen.findByRole("button", { name: "etl" }));
    await screen.findByText("why did it fail?");
    chatSend.mockResolvedValue("msg-assistant");
    const composer = screen.getByRole("textbox", { name: "Message" });
    await user.type(composer, "Investigate again");
    await user.click(screen.getByRole("button", { name: "Engine · AI providers" }));
    await user.click(await screen.findByRole("button", { name: /Codex CLI/ }));
    expect(screen.getByText("Sending will start a new conversation with Codex CLI.")).toBeInTheDocument();
    expect(composer).toHaveValue("Investigate again");
    expect(createChatSession).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Engine · Codex CLI" }));
    await user.click(screen.getByRole("button", { name: "AI providers" }));
    expect(screen.queryByText("Sending will start a new conversation with Codex CLI.")).not.toBeInTheDocument();
    expect(updateChatSession).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Engine · AI providers" }));
    await user.click(await screen.findByRole("button", { name: /Codex CLI/ }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chatSend).toHaveBeenCalledWith("next", "Investigate again"));
    expect(createChatSession).toHaveBeenCalledExactlyOnceWith({
      assistantId: current.assistantId, title: current.title, job, modelId: "agent:codex::"
    });
    expect(selectWorkspaces).toHaveBeenCalledWith(account.id, account.region, "next", []);
    expect(deleteChatSession).not.toHaveBeenCalled();
  });

  it("restores the draft and removes the new conversation if workspace setup fails", async () => {
    const user = userEvent.setup();
    const account = { id: "qa", region: "eu-central-1" };
    const source = session({ messageCount: 1, workspaceIds: [] });
    listChatSessions.mockResolvedValue([source]);
    listChatMessages.mockResolvedValue([message()]);
    localAgentStatus.mockResolvedValue({ enabled: true, authenticated: true, models: [] });
    createChatSession.mockResolvedValueOnce("unfinished");
    selectWorkspaces.mockRejectedValueOnce(new Error("Workspace setup failed"));
    deleteChatSession.mockResolvedValueOnce(undefined);
    renderPanel(vi.fn(), account);

    await user.click(await screen.findByRole("button", { name: source.title }));
    await screen.findByText("why did it fail?");
    await user.click(screen.getByRole("button", { name: "Engine · AI providers" }));
    await user.click(screen.getByRole("button", { name: /Codex CLI/ }));
    const composer = screen.getByRole("textbox", { name: "Message" });
    await user.type(composer, "Retry diagnosis{Enter}");

    await waitFor(() => expect(deleteChatSession).toHaveBeenCalledExactlyOnceWith("unfinished"));
    expect(composer).toHaveValue("Retry diagnosis");
    expect(screen.getByText("why did it fail?")).toBeInTheDocument();
    expect(chatSend).not.toHaveBeenCalled();
  });

  it("keeps a model change within one provider in the existing conversation", async () => {
    const user = userEvent.setup();
    const source = provider();
    listLlmProviders.mockResolvedValue([
      { ...source, models: [...source.models, { ...source.models[0], id: "m2", modelId: "same-provider-model" }] },
      { ...source, id: "p2", name: "Other provider", models: [{ ...source.models[0], id: "m3", modelId: "other-provider-model" }] }
    ]);
    const current = session({ modelId: "m1", messageCount: 1 });
    listChatSessions.mockResolvedValue([current]);
    listChatMessages.mockResolvedValue([message()]);
    updateChatSession.mockResolvedValue(undefined);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: current.title }));
    await screen.findByText("why did it fail?");
    await user.click(screen.getByRole("combobox", { name: "Model" }));
    await user.click(screen.getByRole("option", { name: "other-provider-model" }));
    expect(screen.getByText("Sending will start a new conversation with Other provider.")).toBeInTheDocument();
    expect(createChatSession).not.toHaveBeenCalled();
    expect(updateChatSession).not.toHaveBeenCalled();

    await user.click(screen.getByRole("combobox", { name: "Model" }));
    await user.click(screen.getByRole("option", { name: "same-provider-model" }));
    expect(updateChatSession).toHaveBeenCalledExactlyOnceWith({ id: current.id, modelId: "m2" });
    expect(createChatSession).not.toHaveBeenCalled();
  });

  it("filters assistants and conversations together", async () => {
    const user = userEvent.setup();
    listChatAssistants.mockResolvedValue([assistant(), assistant({ id: "a2", name: "Spark tuning", builtIn: false })]);
    listChatSessions.mockResolvedValue([
      session(),
      session({ id: "s2", assistantId: "a2", title: "shuffle spill" })
    ]);
    renderPanel();

    await screen.findByText("EMR failure analysis");
    await user.type(screen.getByRole("searchbox"), "shuffle");

    // Matching a session keeps its assistant visible, so searching a job id finds
    // the conversation without knowing which assistant owns it.
    expect(screen.getByText("Spark tuning")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "shuffle spill" })).toBeInTheDocument();
    expect(screen.queryByText("EMR failure analysis")).not.toBeInTheDocument();
  });

  it("shows the generated title as soon as the backend names the conversation", async () => {
    const user = userEvent.setup();
    chatSend.mockResolvedValue("msg-assistant");
    listChatSessions.mockResolvedValue([session({ title: "New conversation" })]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(streamHandlers).not.toBeNull());

    // The title lands before the answer does, so the sidebar stops saying "New
    // conversation" while tools are still running.
    listChatSessions.mockResolvedValue([session({ title: "Driver OOM on job-abc" })]);
    streamHandlers!.onTitle({ sessionId: "s1", title: "Driver OOM on job-abc" });

    // Both the sidebar entry and the conversation header pick it up.
    const renamed = await screen.findAllByRole("button", { name: "Driver OOM on job-abc" });
    expect(renamed).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "New conversation" })).not.toBeInTheDocument();
  });

  it("shows a failed send once, not twice", async () => {
    const user = userEvent.setup();
    chatSend.mockResolvedValue("msg-assistant");
    // The backend records the error on the assistant row and also emits
    // chat:error. Rendering both the persisted row and the streaming turn would
    // print the same stack twice.
    listChatMessages.mockResolvedValue([
      message({ content: "why did it fail?" }),
      message({
        id: "msg2",
        seq: 1,
        role: "assistant",
        content: null,
        modelId: "qwen3.8-flash",
        durationMs: 388,
        error: "Could not reach https://api.b.ai/v1/chat/completions: dns error"
      })
    ]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    await waitFor(() => expect(streamHandlers).not.toBeNull());

    streamHandlers!.onError({
      sessionId: "s1",
      messageId: "msg2",
      message: "Could not reach https://api.b.ai/v1/chat/completions: dns error"
    });

    const shown = await screen.findAllByText(/Could not reach/);
    expect(shown).toHaveLength(1);
    // And no streaming bubble is left behind under it.
    expect(screen.queryByText(/Waiting for model/)).not.toBeInTheDocument();
  });

  it("changes the conversation's model", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    // The picker shows the model resolved for this session.
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveTextContent("claude-opus-4-8");
  });

  it("stops a regeneration that has not produced anything yet", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message({ content: "why did it fail?" }),
      message({ id: "msg2", seq: 1, role: "assistant", content: "driver OOM" })
    ]);
    // A regenerate that never resolves — the provider accepted the connection and
    // then went quiet, which is what made Stop look dead.
    regenerateChatMessage.mockReturnValue(new Promise(() => {}));
    chatCancel.mockResolvedValue(true);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));

    // The action row only exists while the reply is hovered, and driving that with
    // userEvent's pointer sequence unmounts the row mid-gesture. fireEvent keeps
    // the hover state put, which is all this test needs — the row's own hover
    // behaviour is covered in MessageList.test.tsx.
    fireEvent.mouseEnter(await screen.findByText("driver OOM"));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));

    await waitFor(() => expect(regenerateChatMessage).toHaveBeenCalledWith("s1", "msg2", undefined));

    // The turn shows as in flight, so Stop replaces Send.
    expect(screen.getByText("Waiting for model…")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() => expect(chatCancel).toHaveBeenCalledWith("s1"));
    // Cleared here rather than on chat:done: the request may still be unwinding,
    // and leaving the turn up with no Stop button is the bug being fixed.
    await waitFor(() => expect(screen.queryByText(/Waiting for model/)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("loads a past question into the composer and re-answers on Enter", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message({ content: "why did it fail?" }),
      message({ id: "msg2", seq: 1, role: "assistant", content: "driver OOM" })
    ]);
    updateChatMessage.mockResolvedValue("msg-assistant");
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    await screen.findByText("why did it fail?");

    // Edit loads the question into the composer rather than an inline textarea.
    fireEvent.mouseEnter(screen.getByText("why did it fail?"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const composer = screen.getByLabelText("Message");
    expect(composer).toHaveValue("why did it fail?");

    await user.clear(composer);
    await user.type(composer, "why did the executors fail?{Enter}");

    await waitFor(() =>
      expect(updateChatMessage).toHaveBeenCalledWith("s1", "msg1", "why did the executors fail?")
    );
  });

  it("re-answers even when an edit leaves the text unchanged", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message({ content: "why did it fail?" }),
      message({ id: "msg2", seq: 1, role: "assistant", content: "driver OOM" })
    ]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    await screen.findByText("why did it fail?");

    fireEvent.mouseEnter(screen.getByText("why did it fail?"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const composer = screen.getByLabelText("Message");
    expect(composer).toHaveValue("why did it fail?");

    // In edit mode, sending is a regenerate: unchanged text still re-answers.
    await user.type(composer, "{Enter}");
    await waitFor(() =>
      expect(updateChatMessage).toHaveBeenCalledWith("s1", "msg1", "why did it fail?")
    );
    // The editing banner is gone and the composer is back to composing.
    expect(screen.queryByText(/Editing a message/)).not.toBeInTheDocument();
    expect(composer).toHaveValue("");
  });

  it("clears context with Cmd+K on the chat page", async () => {
    const user = userEvent.setup();
    clearChatContext.mockResolvedValue(true);
    listChatMessages.mockResolvedValue([message()]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    await screen.findByText("why did it fail?");

    fireEvent.keyDown(document, { key: "k", metaKey: true });

    await waitFor(() => expect(clearChatContext).toHaveBeenCalledWith("s1"));
    // Clearing context is not a deletion — the message stays on screen.
    expect(screen.getByText("why did it fail?")).toBeInTheDocument();
  });

  it("opens provider settings for an errored reply", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message({ content: "why did it fail?" }),
      message({
        id: "msg2",
        seq: 1,
        role: "assistant",
        content: null,
        modelId: "claude-opus-4-8",
        error: "The provider returned HTTP 401."
      })
    ]);
    const onConfigure = vi.fn();
    renderPanel(onConfigure);

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));

    // The errored reply is from p1's model, so the link carries that provider id.
    await user.click(await screen.findByRole("button", { name: /open provider settings/i }));
    expect(onConfigure).toHaveBeenCalledWith("p1");
  });

  it("clears the streaming bubble when regeneration rejects before a terminal event", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message({ content: "why did it fail?" }),
      message({ id: "msg2", seq: 1, role: "assistant", content: "driver OOM" })
    ]);
    // A pre-HTTP failure (e.g. the picked model is not on an enabled provider)
    // rejects the invoke without a chat:error/chat:done terminal event.
    regenerateChatMessage.mockRejectedValue(new Error("No model is configured."));
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    fireEvent.mouseEnter(await screen.findByText("driver OOM"));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));

    await waitFor(() => expect(regenerateChatMessage).toHaveBeenCalledWith("s1", "msg2", undefined));
    // The rejection must clear the in-flight turn — no spinner left spinning.
    await waitFor(() => expect(screen.queryByText(/Waiting for model/)).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("shows a short error with an expandable diagnostics disclosure", async () => {
    const user = userEvent.setup();
    listChatMessages.mockResolvedValue([
      message({ content: "why did it fail?" }),
      message({
        id: "msg2",
        seq: 1,
        role: "assistant",
        content: null,
        modelId: "gpt-x",
        durationMs: 300,
        error: "The provider returned HTTP 401.",
        errorDetails: {
          method: "POST",
          url: "https://gw.example/v1/chat/completions",
          httpStatus: 401,
          providerReason: "invalid api key",
          responseBody: '{"error":{"message":"invalid api key"}}'
        }
      })
    ]);
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "job-abc analysis" }));
    expect(await screen.findByText("The provider returned HTTP 401.")).toBeInTheDocument();

    // Diagnostics are collapsed behind the short line by default.
    expect(screen.queryByText(/https:\/\/gw\.example/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Details" }));

    expect(screen.getByText(/POST/)).toBeInTheDocument();
    expect(screen.getByText("Provider reason")).toBeInTheDocument();
    expect(screen.getByText("invalid api key")).toBeInTheDocument();
    expect(screen.getByText("HTTP status")).toBeInTheDocument();
  });
});
