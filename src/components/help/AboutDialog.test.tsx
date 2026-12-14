import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { appUpdater } from "@/services/appUpdater";
import { AboutDialog } from "./AboutDialog";

vi.mock("@/services/appUpdater", () => ({
  appUpdater: { checkForUpdate: vi.fn() }
}));

describe("AboutDialog", () => {
  it("renders app version details", () => {
    render(<AboutDialog open onOpenChange={() => {}} />);

    expect(screen.getByRole("dialog", { name: /EMR on EKS Management Tool/i })).toBeInTheDocument();
    expect(screen.getByText(/Version:/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Check for updates/i })).toBeInTheDocument();
  });

  it("refreshes download progress beside the install button and clears it on failure", async () => {
    const user = userEvent.setup();
    let failInstall = () => {};
    const install = vi.fn(
      (_onProgress?: (percent: number) => void) => new Promise<void>((_, reject) => {
        failInstall = () => reject(new Error("network"));
      })
    );
    vi.mocked(appUpdater.checkForUpdate).mockResolvedValueOnce({
      status: "available",
      version: "0.2.0",
      install
    });
    render(<AboutDialog open onOpenChange={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Check for updates" }));
    const button = await screen.findByRole("button", { name: "Install 0.2.0" });
    await user.click(button);
    expect(button).toHaveAccessibleName("Downloading update...");
    expect(button).toBeDisabled();
    const progress = screen.getByRole("progressbar", { name: "Update download progress" });
    expect(progress).not.toHaveAttribute("aria-valuenow");

    const reportProgress = install.mock.calls[0][0];
    act(() => reportProgress?.(18));
    expect(progress).toHaveTextContent("18%");
    act(() => reportProgress?.(67));
    expect(progress).toHaveTextContent("67%");

    await act(async () => failInstall());
    expect(progress).not.toBeInTheDocument();
    expect(button).toHaveAccessibleName("Install 0.2.0");
    expect(button).toBeEnabled();
  });
});
