import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { AiAssistantPage } from "./AiAssistantPage";
import { TooltipProvider } from "@/components/ui/tooltip";

// The two ported panels own their own data fetching; this suite is about the
// tab shell, so they are stubbed to keep it free of Tauri mocking.
vi.mock("@/components/ai/server/McpServerPanel", () => ({
  McpServerPanel: () => <div data-testid="mcp-server-panel">Server</div>
}));

vi.mock("@/components/ai/server/McpAuditPanel", () => ({
  McpAuditPanel: () => <div data-testid="mcp-audit-panel">Audit</div>
}));

vi.mock("@/components/ai/settings/LlmSettingsPanel", () => ({
  LlmSettingsPanel: ({ preselectProviderId }: { preselectProviderId?: string | null }) => (
    <div data-testid="llm-settings-panel" data-preselect={preselectProviderId ?? ""}>
      Settings
    </div>
  )
}));

vi.mock("@/components/ai/server/RedactionPanel", () => ({
  RedactionPanel: () => <div data-testid="redaction-panel">Redaction</div>
}));

vi.mock("@/components/ai/chat/ChatPanel", () => ({
  ChatPanel: ({ onConfigureModels }: { onConfigureModels: (providerId?: string) => void }) => (
    <div data-testid="chat-panel">
      <textarea aria-label="Draft message" />
      <button type="button" onClick={() => onConfigureModels()}>
        Configure a provider
      </button>
      <button type="button" onClick={() => onConfigureModels("prov-1")}>
        Fix an errored provider
      </button>
    </div>
  )
}));

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AiAssistantPage />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

describe("AiAssistantPage", () => {
  it("keeps operational settings out of the chat toolbar", () => {
    renderPage();
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.queryByRole("tab",{name:"Providers"})).toBeNull();
    expect(screen.getByRole("tab", { name: "Chat", selected: true })).toBeInTheDocument();
  });

  it("cycles only Chat and Runbooks with Tab and Shift+Tab", () => {
    renderPage();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(screen.getByRole("tab", { name: "Runbooks", selected: true })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "Tab", shiftKey: true });
    const chat = screen.getByRole("tab", { name: "Chat", selected: true });
    fireEvent.keyDown(chat, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("tab", { name: "Runbooks", selected: true })).toHaveFocus();
    fireEvent.keyDown(document.body, { key: "Tab" });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Draft message" }), { key: "Tab" });
    expect(screen.getByRole("tab", { name: "Chat", selected: true })).toBeInTheDocument();
  });

  it("opens the redaction panel from its tab", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab",{name:"AI settings"}));
    await user.click(screen.getByRole("tab", { name: "Redaction" }));
    expect(screen.getByTestId("redaction-panel")).toBeInTheDocument();
  });

  it("keeps the ported MCP server and audit panels reachable", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab",{name:"AI settings"}));
    await user.click(screen.getByRole("tab", { name: "MCP Server" }));
    expect(screen.getByTestId("mcp-server-panel")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Audit" }));
    expect(screen.getByTestId("mcp-audit-panel")).toBeInTheDocument();
  });

  it("opens the providers panel from its tab", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("tab",{name:"AI settings"}));
    await user.click(screen.getByRole("tab", { name: "Providers" }));
    expect(screen.getByTestId("llm-settings-panel")).toBeInTheDocument();
  });

  it("sends an unconfigured user from Chat to Providers", async () => {
    const user = userEvent.setup();
    renderPage();

    // Chat's empty state links straight to the tab that fixes the problem,
    // rather than telling the user to go find it.
    await user.click(screen.getByRole("button", { name: "Configure a provider" }));

    expect(screen.getByRole("tab", { name: "Providers", selected: true })).toBeInTheDocument();
    expect(screen.getByTestId("llm-settings-panel")).toBeInTheDocument();
  });

  it("routes an errored reply to the provider settings with that provider preselected", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Fix an errored provider" }));

    expect(screen.getByRole("tab", { name: "Providers", selected: true })).toBeInTheDocument();
    expect(screen.getByTestId("llm-settings-panel")).toHaveAttribute("data-preselect", "prov-1");
  });
});
