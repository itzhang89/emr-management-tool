import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SecretsPage />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
    const row = screen.getByText(names[4]).closest("tr")!;
    expect(within(row).getAllByRole("button")).toHaveLength(5);
    expect(within(row).getByRole("button", { name: "Delete secret" })).toBeEnabled();
  }
});
