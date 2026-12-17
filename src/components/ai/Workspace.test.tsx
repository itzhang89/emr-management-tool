import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, it, expect, vi } from "vitest";
import { tauriClient as api } from "@/services/tauriClient";
import { RunbooksPanel } from "./runbooks/RunbooksPanel";
import { McpAuditPanel } from "./server/McpAuditPanel";
import { AssistantFormDialog } from "./chat/AssistantFormDialog";
import type { RemediationRunbook } from "@/types/domain";
function mount(content: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
  it("opens only the selected audit payload after keyboard selection", async () => {
    vi.spyOn(api, "listLlmProviders").mockResolvedValue([]);
    const row = {
      id: "record",
      tool: "find_job",
      status: "error",
      timestamp: new Date().toISOString(),
      durationMs: 26
    };
    const page = vi
      .spyOn(api, "auditPage")
      .mockResolvedValue({ entries: [row], tools: ["find_job"], anchor: 4, total: 1, newer: 0 });
    const detail = vi
      .spyOn(api, "auditDetail")
      .mockResolvedValue({ ...row, args: {}, result: {}, error: "Sample failure" });
    const user = mount(<McpAuditPanel />);
    await screen.findByRole("button", { name: "find_job" });
    expect(page).toHaveBeenCalledWith(expect.objectContaining({ limit: 20, hours: 24 }));
    expect(detail).not.toHaveBeenCalled();
    await user.keyboard("{ArrowUp}{Enter}");
    expect(await screen.findByText("Sample failure")).toBeInTheDocument();
    expect(detail).toHaveBeenCalledWith("record");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
