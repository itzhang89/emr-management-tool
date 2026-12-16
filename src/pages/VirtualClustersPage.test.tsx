import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSessionStore } from "@/stores/sessionStore";
import { VirtualClusterSelect } from "@/components/emr/VirtualClusterSelect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VirtualClustersPage } from "@/pages/VirtualClustersPage";

const useVirtualClusters = vi.fn();
let region = "eu-west-1";

vi.mock("@/hooks/useEmr", () => ({
  useVirtualClusters: (...args: unknown[]) => useVirtualClusters(...args)
}));

vi.mock("@/hooks/useAwsSettings", () => ({
  useActiveAwsAccount: () => ({
    data: {
      id: "acct-test",
      name: "test-account",
      region,
      accessKeyIdMasked: "AKIA****",
      isActive: true,
      identity: { account: "123456789012", arn: "arn:aws:iam::123456789012:user/test-user", userId: "x" }
    }
  })
}));

describe("VirtualClustersPage", () => {
  beforeEach(() => {
    region = "eu-west-1";
    localStorage.clear();
    useSessionStore.getState().resetAccountScopedSession();
  });

  it("filters, switches and restores only running clusters by region", async () => {
    const user = userEvent.setup();
    const old = { id: "vc-1", name: "old", state: "RUNNING", createdAt: "2025-01-01", namespace: "alpha", eksClusterName: "eks-a" };
    const latest = { ...old, id: "vc-2", name: "latest", createdAt: "2026-01-01", namespace: "beta" };
    const stopped = { ...latest, id: "vc-3", name: "stopped", state: "TERMINATED" };
    useVirtualClusters.mockReturnValue({ data: { clusters: [old, stopped, latest] } });
    const view = render(<VirtualClustersPage />);
    expect(within(screen.getByRole("row", { name: /latest/ })).getByText("Current cluster")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Use" }));
    expect(within(screen.getByRole("row", { name: /old/ })).getByText("Current cluster")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Other 1" }));
    expect(screen.queryByText("old")).toBeNull();
    expect(screen.getByText("stopped")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "All 3" }));
    await user.type(screen.getByRole("searchbox"), "ALPHA");
    expect(screen.getByText("old")).toBeVisible();
    expect(screen.queryByText("latest")).toBeNull();
    view.unmount();
    useSessionStore.getState().resetAccountScopedSession();
    const selector = render(<VirtualClusterSelect />);
    expect(screen.getByRole("combobox")).toHaveTextContent("old");
    await user.click(screen.getByRole("combobox"));
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.queryByText("stopped")).toBeNull();
    await user.keyboard("{Escape}");
    region = "us-east-1";
    selector.rerender(<VirtualClusterSelect />);
    expect(screen.getByRole("combobox")).toHaveTextContent("latest");
    region = "eu-west-1";
    selector.rerender(<VirtualClusterSelect />);
    expect(screen.getByRole("combobox")).toHaveTextContent("old");
    useVirtualClusters.mockReturnValue({ data: { clusters: [latest, stopped] } });
    selector.rerender(<VirtualClusterSelect />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("latest")).toBeVisible();
    useVirtualClusters.mockReturnValue({ data: { clusters: [stopped] } });
    selector.rerender(<VirtualClusterSelect />);
    expect(screen.getByText("No running clusters")).toBeVisible();
  });

  it("expands and collapses details in a cluster row", async () => {
    useVirtualClusters.mockReturnValue({
      data: {
        clusters: [
          {
            id: "vc-1",
            name: "analytics",
            state: "RUNNING",
            namespace: "spark",
            eksClusterName: "eks-prod",
            createdAt: "2026-06-10T00:00:00Z"
          }
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    const user = userEvent.setup();
    const queryClient = new QueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <VirtualClustersPage />
      </QueryClientProvider>
    );

    const row = screen.getByRole("row", { name: /analytics/i });
    await user.click(within(row).getByRole("button", { name: /View Details/i }));
    expect(screen.getByText("Raw state")).toBeInTheDocument();
    expect(screen.getAllByText("vc-1")).toHaveLength(2);
    expect(screen.getAllByText("eks-prod")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "analytics" }));
    expect(screen.queryByText("Raw state")).toBeNull();
  });

  it("shows a region-focused hint when the API returns an empty cluster list", () => {
    useVirtualClusters.mockReturnValue({
      data: { clusters: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });

    render(
      <QueryClientProvider client={new QueryClient()}>
        <VirtualClustersPage />
      </QueryClientProvider>
    );

    expect(screen.getByText(/No virtual clusters in eu-west-1/i)).toBeInTheDocument();
    expect(screen.getByText(/region configured for this account/i)).toBeInTheDocument();
    expect(screen.getByText("test-account")).toBeInTheDocument();
  });
});
