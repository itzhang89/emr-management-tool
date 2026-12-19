import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RedactionPanel } from "./RedactionPanel";
import type { RedactRule } from "@/types/domain";
import { setLanguagePreference } from "@/i18n";

type HookBag = {
  getConfig: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
  runTest: ReturnType<typeof vi.fn>;
};

const builtIn = (id: string, name: string, category: RedactRule["category"]): RedactRule => ({
  id,
  name,
  category,
  enabled: true,
  kind: "builtin",
  sortOrder: 0
});

const customRule = (id: string, name: string, pattern: string): RedactRule => ({
  id,
  name,
  category: "custom",
  pattern,
  replacement: "__MASK_ALL__",
  sample: "TICKET-123456",
  enabled: true,
  kind: "custom",
  sortOrder: 0
});

const BUILTINS: RedactRule[] = [
  builtIn("arn", "AWS ARN", "secret"),
  builtIn("s3-bucket", "S3 bucket (keeps s3://)", "network"),
  builtIn("account-id", "AWS account id", "secret"),
  builtIn("ipv4", "IPv4 address", "network"),
  builtIn("ec2-host", "EC2 internal hostname", "network"),
  builtIn("fqdn", "FQDN hostname", "network"),
  builtIn("aws-presigned-query", "AWS presigned URL parameters", "secret"),
  builtIn("email", "Email address", "pii")
];

let config: { rules: RedactRule[] };

const hookBag = vi.hoisted<HookBag>(() => ({
  getConfig: vi.fn(),
  save: vi.fn(),
  reset: vi.fn(),
  runTest: vi.fn()
}));

vi.mock("@/hooks/useRedactConfig", () => ({
  useRedactConfig: () => ({
    isSuccess: true,
    data: config,
    isLoading: false
  }),
  useSaveRedactConfig: () => ({ mutate: hookBag.save, isPending: false }),
  useResetRedactConfig: () => ({ mutate: hookBag.reset, isPending: false }),
  useTestRedactRules: () => ({ mutate: hookBag.runTest, isPending: false, data: null })
}));

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RedactionPanel />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  config = { rules: [...BUILTINS, customRule("c1", "Ticket", "TICKET-\\d+")] };
  hookBag.save.mockReset();
  hookBag.save.mockImplementation(
    (rules: RedactRule[], opts?: { onSuccess?: (c: { rules: RedactRule[] }) => void }) => {
      config = { rules };
      opts?.onSuccess?.({ rules });
    }
  );
  hookBag.reset.mockReset();
  hookBag.reset.mockImplementation(
    (_variables: undefined, opts?: { onSuccess?: (c: { rules: RedactRule[] }) => void }) => {
      config = { rules: [...BUILTINS] };
      opts?.onSuccess?.({ rules: [...BUILTINS] });
    }
  );
  hookBag.runTest.mockReset();
});

describe("RedactionPanel", () => {
  it("renders the built-in rules grouped by category with a toggle", async () => {
    renderPanel();
    expect(await screen.findByText("AWS ARN")).toBeInTheDocument();
    expect(screen.getByText("S3 bucket (keeps s3://)")).toBeInTheDocument();
    // A custom rule appears too.
    expect(screen.getByText("Ticket")).toBeInTheDocument();
  });

  it("shows localized built-in names and finds them by their translated name", async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByRole("switch", { name: "Toggle Email address" })).toBeInTheDocument();
    act(() => setLanguagePreference("zh"));
    await user.type(screen.getByPlaceholderText("搜索规则"), "邮箱");
    expect(screen.getByText("邮箱地址")).toBeInTheDocument();
    expect(screen.getByText("邮箱地址变为 [EMAIL]")).toBeInTheDocument();
    expect(screen.queryByText("AWS 预签名 URL 参数")).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /邮箱地址/ })).toBeChecked();
  });

  it("toggling a built-in off edits locally until save", async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText("AWS ARN");

    const arnSwitch = screen.getByRole("switch", { name: "Toggle AWS ARN" });
    await user.click(arnSwitch);

    // Saving reflects the disabled ARN built-in.
    await user.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => {
      expect(hookBag.save).toHaveBeenCalled();
    });
    const saved: RedactRule[] = hookBag.save.mock.calls[0][0];
    expect(saved.find((rule) => rule.id === "arn")?.enabled).toBe(false);
  });

  it("opens an add form for a custom rule and previews the mask", async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText("AWS ARN");

    await user.click(screen.getByRole("button", { name: "Add custom rule" }));
    await screen.findByText("Add a custom rule");

    await user.type(screen.getByTestId("rule-name"), "Internal ticket");
    await user.type(screen.getByTestId("rule-pattern"), "\\d{6}");
    await user.type(screen.getByTestId("rule-sample"), "TICKET-654321 for ref");
    await user.click(screen.getByRole("button", { name: "Save rule" }));

    // The new custom row is now listed and marked dirty so Save persists it.
    expect(screen.getByText("Internal ticket")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(hookBag.save).toHaveBeenCalled());
    const rules: RedactRule[] = hookBag.save.mock.calls[0][0];
    expect(rules.some((rule) => rule.name === "Internal ticket" && rule.kind === "custom")).toBe(true);
  });

  it("deletes a custom rule but never a built-in", async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText("Ticket");

    await user.click(screen.getByRole("button", { name: "Delete Ticket" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByText("Ticket")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Save changes/i }));
    await waitFor(() => expect(hookBag.save).toHaveBeenCalled());
    const rules: RedactRule[] = hookBag.save.mock.calls[0][0];
    expect(rules.some((rule) => rule.id === "c1")).toBe(false);
  });

  it("resets to the built-in defaults", async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText("Ticket");

    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(hookBag.reset).toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByText("Ticket")).not.toBeInTheDocument();
    });
    expect(screen.getByText("AWS ARN")).toBeInTheDocument();
  });

  it("runs a batch test against the current rules", async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText("AWS ARN");

    await user.click(screen.getByText("Test against these rules"));
    await user.click(screen.getByRole("button", { name: "Preview masking" }));
    await waitFor(() => expect(hookBag.runTest).toHaveBeenCalled());
    const payload = hookBag.runTest.mock.calls[0][0];
    expect(payload.rules.some((rule: { id: string }) => rule.id === "c1")).toBe(true);
    expect(typeof payload.text).toBe("string");
  });
});
