import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { LocalAgentSettings } from "./LocalAgentSettings";

const configure = vi.fn();
vi.mock("@/hooks/useAwsSettings", () => ({ useActiveAwsAccount: () => ({}) }));
vi.mock("@/components/s3/S3PathPicker", () => ({ S3PathPickerDialog: () => null }));
vi.mock("@/i18n", () => ({ useT: () => (text: string) => text }));
vi.mock("@/services/tauriClient", () => ({
  tauriClient: {
    localAgentStatus: async (kind: string) => ({
      path: "/bin/" + kind,
      enabled: true,
      authenticated: true,
      providerHost: kind === "claude" ? "api.deepseek.com" : null
    }),
    configureClaudePath: (...args: unknown[]) => configure(...args)
  }
}));

it("shows the compatible host without opening optional Claude settings", async () => {
  const user = userEvent.setup();
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <LocalAgentSettings />
    </QueryClientProvider>
  );
  expect(await screen.findByText("api.deepseek.com")).toBeVisible();
  const toggle = screen.getByText("Authentication and configuration (optional)");
  expect(toggle.closest("details")).not.toHaveAttribute("open");
  await user.click(toggle);
  configure.mockResolvedValue({ claudePaths: { directory: "/custom/claude" } });
  await user.click(screen.getByRole("button", { name: "Choose folder" }));
  await waitFor(() => expect(configure).toHaveBeenCalledWith(true, false));
  expect(await screen.findByText("/custom/claude")).toBeVisible();
  expect(client.getQueryData(["local-agent", "codex"])).toMatchObject({ path: "/bin/codex" });
});
