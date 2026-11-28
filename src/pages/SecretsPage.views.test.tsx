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

it("compresses the example tree and remembers the checkbox separately for each account", async () => {
  const { client } = renderPage();
  const checkbox = () => screen.getByRole("checkbox", { name: "Tree view" });
  expect(checkbox()).not.toBeChecked();
  expect(screen.getByText(names[0])).toBeInTheDocument();

  fireEvent.click(checkbox());
  const root = screen.getByRole("button", { name: "aaaa-bbbb-ccccc" });
  expect(root).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "dddd1" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "dddd2" })).toBeInTheDocument();
  expect(screen.getByText("dddd3-eeee2")).toHaveAttribute("title", names[4]);

  fireEvent.click(root);
  expect(screen.queryByText("dddd3-eeee2")).not.toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText("Search by name or ARN"), {
    target: { value: "dddd3" }
  });
  expect(screen.getByText(names[4])).toBeInTheDocument();

  act(() => client.setQueryData(["aws-accounts"], [otherAccount]));
  await screen.findByText("Account B · us-east-1");
  expect(checkbox()).not.toBeChecked();

  act(() => client.setQueryData(["aws-accounts"], [account]));
  await screen.findByText("Account A · us-east-1");
  expect(checkbox()).toBeChecked();
  expect(screen.getByRole("button", { name: "aaaa-bbbb-ccccc" })).toBeInTheDocument();
});

it("reduces optional columns in order and keeps all five actions in each secret row", () => {
  let width = 1000;
  let resize = () => {};
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) {
      resize = callback;
    }
    observe() {}
    disconnect() {}
  });

  renderPage();
  fireEvent.click(screen.getByRole("checkbox", { name: "Tree view" }));
  const headings = () => screen.getAllByRole("columnheader").map((header) => header.textContent);
  expect(headings()).toEqual(["Name", "Description", "Tags", "Last changed", "Actions"]);

  for (const [nextWidth, columns] of [
    [850, ["Name", "Tags", "Last changed", "Actions"]],
    [700, ["Name", "Last changed", "Actions"]],
    [400, ["Name", "Actions"]]
  ] as const) {
    width = nextWidth;
    act(resize);
    expect(headings()).toEqual(columns);
    expect(screen.getByRole("button", { name: "aaaa-bbbb-ccccc" }).closest("td"))
      .toHaveAttribute("colspan", String(columns.length));
    const row = screen.getByText("dddd3-eeee2").closest("tr")!;
    expect(within(row).getAllByRole("button")).toHaveLength(5);
    expect(within(row).getByRole("button", { name: "Delete secret" })).toBeEnabled();
  }
});
