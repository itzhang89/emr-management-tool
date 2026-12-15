import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AwsAccountSummary, SecretSummary } from "@/types/domain";
import { SecretsPage } from "./SecretsPage";

const account: AwsAccountSummary = {
  id: "account-a",
  name: "Account A",
  region: "us-east-1",
  accessKeyIdMasked: "****",
  isActive: true
};
const otherAccount = { ...account, id: "account-b", name: "Account B" };
const names = [
  "aaaa-bbbb-ccccc-dddd1-eeee1",
  "aaaa-bbbb-ccccc-dddd1-eeee2",
  "aaaa-bbbb-ccccc-dddd2-eeee1",
  "aaaa-bbbb-ccccc-dddd2-eeee2",
  "aaaa-bbbb-ccccc-dddd3-eeee2"
];
const secrets: SecretSummary[] = names.map((name) => ({ name, arn: `secret:${name}`, tags: [] }));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, staleTime: Infinity } } });
  client.setQueryData(["aws-accounts"], [account]);
  client.setQueryData(["secrets", account.id, account.region], secrets);
  client.setQueryData(["secrets", otherAccount.id, otherAccount.region], []);
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <SecretsPage />
        </TooltipProvider>
      </QueryClientProvider>
    )
  };
}

beforeEach(() => window.localStorage.clear());

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("compresses the example tree and remembers the view separately for each account", async () => {
  const { client } = renderPage();
  const treeTab = () => screen.getByRole("tab", { name: "Tree view" });
  expect(treeTab()).toHaveAttribute("aria-selected", "false");
  expect(screen.getByText(names[0])).toBeInTheDocument();

  fireEvent.mouseDown(treeTab(), { button: 0 });
  const root = screen.getByRole("button", { name: "aaaa-bbbb-ccccc" });
  expect(root).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "dddd1" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "dddd2" })).toBeInTheDocument();
  expect(screen.getByText("dddd3-eeee2").parentElement).toHaveAttribute("title", names[4]);

  fireEvent.click(root);
  expect(screen.queryByText("dddd3-eeee2")).not.toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText("Search name, description or ARN"), {
    target: { value: "dddd3" }
  });
  expect(screen.getByTitle(names[4])).toHaveTextContent(names[4]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  expect(screen.queryByText("dddd3-eeee2")).not.toBeInTheDocument();

  act(() => client.setQueryData(["aws-accounts"], [otherAccount]));
  await screen.findByText("Account B · us-east-1");
  expect(treeTab()).toHaveAttribute("aria-selected", "false");

  act(() => client.setQueryData(["aws-accounts"], [account]));
  await screen.findByText("Account A · us-east-1");
  expect(treeTab()).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("button", { name: "aaaa-bbbb-ccccc" })).toBeInTheDocument();
});

it("reduces optional columns in order and keeps copy and menu controls in each secret row", () => {
  let width = 1000;
  let resize = () => {};
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    }
  );

  renderPage();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Tree view" }), { button: 0 });
  const headings = () => screen.getAllByRole("columnheader").map((header) => header.textContent);
  expect(headings()).toEqual(["Name", "Description", "Creator", "Last changed", "Actions"]);

  for (const [nextWidth, columns] of [
    [850, ["Name", "Creator", "Last changed", "Actions"]],
    [700, ["Name", "Last changed", "Actions"]],
    [400, ["Name", "Actions"]]
  ] as const) {
    width = nextWidth;
    act(resize);
    expect(headings()).toEqual(columns);
    expect(screen.getByRole("button", { name: "aaaa-bbbb-ccccc" }).closest("td")).toHaveAttribute(
      "colspan",
      String(columns.length)
    );
    const row = screen.getByText("dddd3-eeee2").closest("tr")!;
    expect(within(row).getAllByRole("button")).toHaveLength(3);
    expect(within(row).getByRole("button", { name: "Copy last ARN segment" })).toBeEnabled();
  }
});

it("loads only on open and discards a previous secret's late response", async () => {
  const { tauriClient } = await import("@/services/tauriClient");
  let resolveFirst!: (value: { value: string }) => void;
  const first = new Promise<{ value: string }>((resolve) => {
    resolveFirst = resolve;
  });
  const read = vi
    .spyOn(tauriClient, "getSecretValue")
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce({ value: '{"second":"hidden"}' })
    .mockResolvedValueOnce({ value: '{"second":"new"}' });
  renderPage();
  fireEvent.keyDown(window, { key: "ArrowUp" });
  expect(screen.getByText(names[0]).closest("tr")).toHaveAttribute("aria-selected", "true");
  expect(read).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: "Enter" });
  const drawer = await screen.findByRole("dialog");
  fireEvent.keyDown(drawer, { key: "j" });
  await screen.findByText("second");
  await act(async () => resolveFirst({ value: '{"stale":"other"}' }));
  expect(screen.queryByText("stale")).not.toBeInTheDocument();
  expect(screen.queryByText("hidden")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reveal value" }));
  expect(screen.getByText("hidden")).toBeInTheDocument();
  fireEvent.keyDown(drawer, { key: "j" });
  await screen.findByText("second");
  expect(screen.queryByText("new")).not.toBeInTheDocument();
  expect(screen.queryByText("hidden")).not.toBeInTheDocument();
  expect(read.mock.calls.map(([arn]) => arn)).toEqual(secrets.slice(0, 3).map((secret) => secret.arn));
});

it.each([false, true])("offers to keep the original after migration (keep=%s)", async (keepOriginal) => {
  const { tauriClient } = await import("@/services/tauriClient");
  const source = secrets[0];
  const destination = { ...source, name: "new-secret", arn: "secret:new-secret" };
  const migrate = vi.spyOn(tauriClient, "migrateSecret").mockResolvedValue(destination);
  const remove = vi.spyOn(tauriClient, "deleteSecret").mockResolvedValue(source);
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: `More actions for ${source.name}` }));
  fireEvent.click(screen.getByRole("button", { name: "Migrate to a new name" }));
  const name = screen.getByLabelText("New secret name");
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Create Secret" })).toBeDisabled();
  fireEvent.change(name, { target: { value: destination.name } });
  await act(async () => fireEvent.submit(name.closest("form")!));
  await screen.findByText('New secret "new-secret" was created.');
  expect(migrate).toHaveBeenCalledWith({
    secretId: source.arn,
    name: destination.name,
    accountId: account.id,
    region: account.region
  });
  expect(remove).not.toHaveBeenCalled();
  const keep = screen.getByRole("checkbox", { name: "Keep the original secret" });
  expect(keep).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Schedule deletion" })).toBeDisabled();
  if (keepOriginal) {
    fireEvent.click(keep);
    fireEvent.click(screen.getByRole("button", { name: "Keep the original secret" }));
    expect(remove).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    return;
  }
  fireEvent.change(within(screen.getByRole("dialog")).getByRole("textbox"), {
    target: { value: source.name }
  });
  fireEvent.click(screen.getByRole("button", { name: "Schedule deletion" }));
  await act(async () => {});
  expect(remove).toHaveBeenCalledWith({
    secretId: source.arn,
    recoveryWindowInDays: 7,
    accountId: account.id,
    region: account.region
  });
});

it.each(["Create Secret", "Clone"])(
  "defaults automatic tagging on and submits an opt-out for %s",
  async (mode) => {
    const { tauriClient } = await import("@/services/tauriClient");
    const create = vi.spyOn(tauriClient, "createSecret").mockResolvedValue(secrets[0]);
    vi.spyOn(tauriClient, "getSecretValue").mockResolvedValue({ value: '{"username":"example"}' });
    renderPage();
    if (mode === "Clone") {
      fireEvent.click(screen.getByRole("button", { name: `More actions for ${secrets[0].name}` }));
    }
    fireEvent.click(screen.getByRole("button", { name: mode }));
    const dialog = within(screen.getByRole("dialog"));
    const autoTag = await dialog.findByRole("checkbox", { name: /Auto tags/ });
    expect(autoTag).toBeChecked();
    fireEvent.click(autoTag);
    fireEvent.change(dialog.getByLabelText(/Secret name/), { target: { value: "new-secret" } });
    fireEvent.click(dialog.getByRole("button", { name: mode === "Clone" ? "Clone Secret" : mode }));
    await act(async () => {});
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: "new-secret", autoTag: false }));
  }
);

it.each([true, false])("saves an edited secret with automatic tagging set to %s", async (autoTag) => {
  const { tauriClient } = await import("@/services/tauriClient");
  const source = secrets[0];
  const secretString = '{"username":"example"}';
  vi.spyOn(tauriClient, "getSecretValue").mockResolvedValue({ value: secretString });
  const update = vi.spyOn(tauriClient, "updateSecret").mockResolvedValue(source);
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: `More actions for ${source.name}` }));
  fireEvent.click(screen.getByRole("button", { name: "Edit secret" }));
  const dialog = within(screen.getByRole("dialog"));
  const checkbox = await dialog.findByRole("checkbox", { name: /Auto tags.*lastModifiedBy/ });
  expect(checkbox).toBeChecked();
  if (!autoTag) fireEvent.click(checkbox);
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Save" })));
  expect(update).toHaveBeenCalledWith({ secretId: source.arn, secretString, description: "", autoTag });
});
