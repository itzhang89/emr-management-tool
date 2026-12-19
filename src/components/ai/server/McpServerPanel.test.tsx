import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { tauriClient } from "@/services/tauriClient";
import { McpServerPanel } from "./McpServerPanel";

vi.mock("@/hooks/useAwsSettings", () => ({ useActiveAwsAccount: () => ({ data: undefined }) }));

describe("McpServerPanel", () => {
  it("loads tools on expansion and uses the assistant's categories and policy labels", async () => {
    vi.spyOn(tauriClient, "mcpStatus").mockResolvedValue({ running: false });
    const tools = [
      {
        name: "find_job",
        description: "Find an EMR job.",
        category: "emr"
      },
      { name: "get_job_log_text", category: "emr" },
      { name: "execute_athena_sql", category: "glue" },
      {
        name: "execute_sql_app_log_prod",
        enabled: false,
        isDbhub: true,
        category: "dbhub"
      },
      { name: "propose_rerun_job", category: "runbook" }
    ];
    const listTools = vi.spyOn(tauriClient, "listMcpTools").mockResolvedValue(
      tools.map((tool) => ({ autoApprove: "default_allow", enabled: true, isDbhub: false, ...tool }))
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      render(
        <QueryClientProvider client={client}>
          <McpServerPanel />
        </QueryClientProvider>
      );

      const summary = screen.getByText("Available tools");
      expect(summary.closest("details")).not.toHaveAttribute("open");
      expect(listTools).not.toHaveBeenCalled();

      fireEvent.click(summary);
      const emr = (await screen.findByText("find_job")).closest("li");
      const logs = screen.getByText("get_job_log_text").closest("li");
      const dbhub = screen.getByText("execute_sql_app_log_prod").closest("li");
      expect(emr?.closest("details")).toHaveAttribute("open");
      expect(emr?.closest("details")?.querySelector("summary")).toHaveTextContent("EMR · 1");
      expect(emr).toHaveTextContent("Find job");
      expect(emr).toHaveTextContent("Read only");
      expect(emr).toHaveAttribute("title", "Find an EMR job.");
      expect(logs?.closest("details")).toHaveAttribute("open");
      expect(logs?.closest("details")?.querySelector("summary")).toHaveTextContent("Logs · 1");
      expect(logs).toHaveTextContent("Read log");
      expect(dbhub?.closest("details")).not.toHaveAttribute("open");
      expect(dbhub?.closest("details")?.querySelector("summary")).toHaveTextContent("DBHub · 1");
      expect(dbhub).toHaveTextContent("disabled");

      const glue = screen.getByText("Glue / Athena");
      expect(glue.closest("details")).not.toHaveAttribute("open");
      fireEvent.click(glue);
      expect(glue.closest("details")).toHaveAttribute("open");
      expect(screen.getByText("execute_athena_sql").closest("li")).toHaveTextContent("SQL policy");
      expect(screen.getByText("propose_rerun_job").closest("li")).toHaveTextContent("Requires approval");
      expect(screen.queryByText("Workspaces")).not.toBeInTheDocument();

      fireEvent.click(summary);
      await waitFor(() => expect(summary.nextElementSibling).toHaveAttribute("hidden"));
      fireEvent.click(summary);
      await waitFor(() => expect(summary.nextElementSibling).not.toHaveAttribute("hidden"));
      expect(glue.closest("details")).toHaveAttribute("open");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps the endpoint row mounted and uses the listening port until stopped", async () => {
    const endpointUrl = "http://127.0.0.1:5175/mcp";
    const stopped = { running: false, mcpPort: null, endpointUrl: null };
    const running = { running: true, mcpPort: 5175, endpointUrl };
    const readStatus = vi.spyOn(tauriClient, "mcpStatus").mockResolvedValue(stopped);
    const start = vi
      .spyOn(tauriClient, "mcpStart")
      .mockRejectedValueOnce(new Error("Address in use"))
      .mockResolvedValueOnce(running);
    const stop = vi.spyOn(tauriClient, "mcpStop").mockResolvedValueOnce(true);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      render(
        <QueryClientProvider client={client}>
          <McpServerPanel />
        </QueryClientProvider>
      );

      const startButton = screen.getByRole("button", { name: "Start MCP server" });
      await waitFor(() => expect(startButton).toBeEnabled());
      const endpoint = screen.getByText(endpointUrl);
      const config = screen.getByText("Configure Your AI Assistant");
      expect(config.closest("details")).not.toHaveAttribute("open");
      fireEvent.click(config);
      expect(config.closest("details")).toHaveAttribute("open");
      expect(screen.getByLabelText("Configuration")).toHaveValue(`claude mcp add --transport http emr-eks ${endpointUrl}`);

      const port = screen.getByRole("spinbutton", { name: "MCP Port" });
      fireEvent.change(port, { target: { value: "42" } });
      expect(endpoint).toHaveTextContent("—");
      expect(screen.getByRole("button", { name: "Copy" })).toBeDisabled();
      fireEvent.change(port, { target: { value: "5175" } });

      fireEvent.click(startButton);
      await waitFor(() => expect(readStatus).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(startButton).toBeEnabled());
      expect(screen.getByText(endpointUrl)).toBe(endpoint);

      readStatus.mockResolvedValue(running);
      fireEvent.click(startButton);
      const stopButton = await screen.findByRole("button", { name: "Stop" });
      await waitFor(() => expect(stopButton).toBeEnabled());
      expect(start).toHaveBeenLastCalledWith({ port: 5175 });
      fireEvent.change(port, { target: { value: "6000" } });
      expect(screen.getByText(endpointUrl)).toBe(endpoint);

      readStatus.mockResolvedValue(stopped);
      fireEvent.click(stopButton);
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Stopped"));
      expect(stop).toHaveBeenCalledOnce();
      expect(screen.getByText("http://127.0.0.1:6000/mcp")).toBe(endpoint);
      expect(screen.getByLabelText("Configuration")).toHaveValue(
        "claude mcp add --transport http emr-eks http://127.0.0.1:6000/mcp"
      );
    } finally {
      vi.restoreAllMocks();
    }
  });
});
