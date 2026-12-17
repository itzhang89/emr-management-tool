import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { tauriClient } from "@/services/tauriClient";
import { McpServerPanel } from "./McpServerPanel";

vi.mock("@/hooks/useAwsSettings", () => ({ useActiveAwsAccount: () => ({ data: undefined }) }));

describe("McpServerPanel", () => {
  it("shows the confirmed endpoint only while the server is running", async () => {
    const endpointUrl = "http://127.0.0.1:5175/mcp";
    const stopped = { running: false };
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
      expect(screen.queryByText("Endpoint")).not.toBeInTheDocument();

      fireEvent.click(startButton);
      await waitFor(() => expect(readStatus).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(startButton).toBeEnabled());
      expect(screen.queryByText("Endpoint")).not.toBeInTheDocument();

      readStatus.mockResolvedValue(running);
      fireEvent.click(startButton);
      expect(await screen.findByText(endpointUrl)).toBeInTheDocument();
      expect(start).toHaveBeenLastCalledWith({ port: 5175 });

      readStatus.mockResolvedValue(stopped);
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Stopped"));
      expect(stop).toHaveBeenCalledOnce();
      expect(screen.queryByText(endpointUrl)).not.toBeInTheDocument();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
