import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, it, expect, vi } from "vitest";
import { tauriClient as api } from "@/services/tauriClient";
import { RunbooksPanel } from "./runbooks/RunbooksPanel";
import { McpAuditPanel } from "./server/McpAuditPanel";
import { AssistantFormDialog } from "./chat/AssistantFormDialog";
import { ToolPermissions } from "./chat/ToolPermissions";
import type { RemediationRunbook } from "@/types/domain";
function mount(content: React.ReactNode, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(<QueryClientProvider client={client}>{content}</QueryClientProvider>);
  return userEvent.setup();
}
const legacy: RemediationRunbook = {
  id: "old",
  enabled: true,
  name: "Old rule",
  approved: true,
  priority: 10,
  matchRules: { currentStatusPrefix: "FAILED" },
  actions: [{ type: "advise", message: "test" }, { type: "rerunEmrJob" }],
  createdAt: "",
  updatedAt: ""
};
function setupRules() {
  vi.spyOn(api, "listAwsAccounts").mockResolvedValue([
    { id: "a", name: "Example", region: "eu-central-1", isActive: true, accessKeyIdMasked: "" }
  ]);
  vi.spyOn(api, "listRemediationRunbooks").mockResolvedValue([legacy]);
  return mount(<RunbooksPanel accountId="a" />);
}
afterEach(() => {
  vi.restoreAllMocks();
});
describe("AI workspace", () => {
  it("keeps legacy rules global but revokes approval if the account scope changes", async () => {
    const save = vi.spyOn(api, "updateRemediationRunbook").mockResolvedValue(legacy);
    const user = setupRules();
    await user.click(await screen.findByText(/All accounts/));
    await user.click(await screen.findByText("Current account"));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        "old",
        expect.objectContaining({
          approved: false,
          allAccounts: false,
          matchRules: expect.objectContaining({ accountIds: ["a"] })
        })
      )
    );
  });
  it("does not write on Add and keeps a new rule on the active account", async () => {
    const save = vi.spyOn(api, "createRemediationRunbook").mockResolvedValue(legacy);
    const user = setupRules();
    await user.click(await screen.findByRole("button", { name: "Add" }));
    expect(save).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Name"), "OOM");
    await user.type(screen.getByLabelText("Advice"), "Check logs");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          approved: false,
          allAccounts: false,
          matchRules: expect.objectContaining({ accountIds: ["a"] })
        })
      )
    );
  });
  it.each(["emr-failure-analysis", "custom"])("scopes account discovery for %s", async (assistantId) => {
    const names = ["list_accounts", "find_job", "analyze_job_failure"];
    vi.spyOn(api, "listAwsAccounts").mockResolvedValue([]);
    vi.spyOn(api, "listMcpTools").mockResolvedValue(
      names.map((name) => ({ name, enabled: true, autoApprove: "default_allow", isDbhub: false, category: "emr" }))
    );
    mount(<ToolPermissions assistantId={assistantId} value={names} onChange={() => {}} />);
    await screen.findByText(/EMR ·/);
    expect(screen.getByText("Find job")).toBeInTheDocument();
    expect(screen.getByText("Analyze job failure")).toBeInTheDocument();
    if (assistantId === "emr-failure-analysis") expect(screen.queryByText("Accounts")).not.toBeInTheDocument();
    else expect(screen.getByText("Accounts")).toBeInTheDocument();
  });

  it("keeps edits and unavailable tools when the permissions tab loads", async () => {
    vi.spyOn(api, "listLlmProviders").mockResolvedValue([]);
    vi.spyOn(api, "listMcpTools").mockResolvedValue([]);
    const save = vi.spyOn(api, "updateChatAssistant").mockResolvedValue(undefined);
    const user = mount(
      <AssistantFormDialog
        open
        onOpenChange={() => {}}
        assistant={{
          id: "id",
          name: "Assistant",
          systemPrompt: "initial",
          builtIn: false,
          matchQuestionLanguage: true,
          enabledTools: ["unavailable_tool"],
          sortOrder: 1,
          createdAt: "",
          updatedAt: ""
        }}
      />
    );
    await user.type(screen.getByLabelText("Instructions"), " changed");
    await user.click(screen.getByText("Tool permissions"));
    expect(await screen.findByText("unavailable_tool")).toBeInTheDocument();
    await user.click(screen.getByText("Basics"));
    expect(screen.getByLabelText("Instructions")).toHaveValue("initial changed");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ enabledTools: ["unavailable_tool"], systemPrompt: "initial changed" })
      )
    );
  });
  it("scopes audit requests to the active account and navigates details with J, K, and 1–3", async () => {
    vi.spyOn(api, "listLlmProviders").mockResolvedValue([]);
    const account = { id: "a", name: "Example", region: "eu-central-1", isActive: true, accessKeyIdMasked: "" };
    vi.spyOn(api, "listAwsAccounts").mockResolvedValue([account]);
    const row = {
      id: "record",
      tool: "find_job",
      status: "error",
      timestamp: new Date().toISOString(),
      durationMs: 26
    };
    const next = { ...row, id: "next", tool: "get_job_log_text" };
    const page = vi.spyOn(api, "auditPage").mockImplementation(async ({ accountId }) => ({
      entries: accountId === "a" ? [row, next] : [],
      tools: accountId === "a" ? [row.tool, next.tool] : [],
      anchor: 4,
      total: accountId === "a" ? 2 : 0,
      newer: 0
    }));
    const detail = vi.spyOn(api, "auditDetail").mockImplementation(async (id) => ({
      ...(id === next.id ? next : row),
      args: {},
      result: {},
      error: id === row.id ? "Sample failure" : null
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = mount(<McpAuditPanel />, client);
    await screen.findByRole("button", { name: row.tool });
    expect(page).toHaveBeenCalledWith(expect.objectContaining({ accountId: "a", limit: 20, hours: 24 }));
    expect(detail).not.toHaveBeenCalled();
    await user.keyboard("{ArrowUp}{Enter}");
    expect(await screen.findByText("Sample failure")).toBeInTheDocument();
    expect(detail).toHaveBeenCalledWith(row.id, "a");
    await user.keyboard("2");
    expect(screen.getByRole("tab", { name: "Request arguments", selected: true })).toBeInTheDocument();
    await user.keyboard("3j");
    expect(await screen.findByRole("heading", { name: next.tool })).toBeInTheDocument();
    expect(detail).toHaveBeenLastCalledWith(next.id, "a");
    expect(screen.getByRole("tab", { name: "Response content", selected: true })).toBeInTheDocument();
    await user.keyboard("k1");
    expect(await screen.findByText("Sample failure")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview", selected: true })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: row.tool }));
    act(() => {
      client.setQueryData(["aws-accounts"], [{ ...account, id: "b", name: "Other account" }]);
    });
    await screen.findByText("Current account: Other account");
    await waitFor(() => expect(page).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: "b", offset: 0 })));
    expect(screen.queryByRole("button", { name: row.tool })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
