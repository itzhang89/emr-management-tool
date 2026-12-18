import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { WorkspaceSettings } from "./WorkspaceSettings";
import { WorkspacePicker } from "../chat/WorkspacePicker";
import { WorkspaceFiles, WorkspaceS3Navigation } from "../chat/WorkspaceFiles";
import { selectedWorkspaces } from "@/hooks/useWorkspaces";
import type { ChatSession } from "@/types/domain";
import type { ReactNode } from "react";

const assign = vi.fn();
const list = vi.fn(),
  change = vi.fn(),
  preview = vi.fn();
const account = { id: "a", name: "example", region: "eu-central-1" };
const sql = {
  id: "source",
  root: "s3://example/sql/",
  config: {
    name: "Queries",
    assistantIds: ["emr-failure-analysis"],
    priority: 1,
    enabled: true,
    read: true,
    search: true,
    extensions: "sql",
    ignore: "vendor",
    recursive: true,
    description: "",
    instructions: ""
  }
};
vi.mock("@/services/tauriClient", () => ({
  tauriClient: {
    setAssistantWorkspace: (...a: unknown[]) => assign(...a),
    workspaces: (...a: unknown[]) => list(...a),
    changeWorkspace: (...a: unknown[]) => change(...a),
    workspacePreview: (...a: unknown[]) => preview(...a)
  }
}));
vi.mock("@/hooks/useAwsSettings", () => ({ useActiveAwsAccount: () => ({ data: account }) }));
vi.mock("@/components/s3/S3PathPicker", () => ({ S3PathPickerDialog: () => null }));
vi.mock("@/i18n", () => ({ useT: () => (s: string) => s }));
function show(content: ReactNode) {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}>{content}</QueryClientProvider>);
  return userEvent.setup();
}
beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue([sql]);
});
it("grants an S3 prefix to only the active profile with search guidance", async () => {
  change.mockResolvedValue([sql]);
  const user = show(<WorkspaceSettings />);
  await screen.findByText(sql.root);
  expect(list).toHaveBeenCalledWith(account.id, account.region);
  await user.click(screen.getByRole("button", { name: "Add folder" }));
  await user.click(screen.getByRole("button", { name: "S3 folder" }));
  await user.type(screen.getByRole("textbox", { name: "S3 folder" }), "s3://example/src/");
  await user.type(screen.getByLabelText("Name"), "Application");
  await user.type(screen.getByLabelText("Search instructions"), "Prefer Scala");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(
      "a",
      account.region,
      expect.objectContaining({
        action: "s3",
        uri: "s3://example/src/",
        config: expect.objectContaining({ name: "Application", instructions: "Prefer Scala" })
      })
    )
  );
});
it("does not remove a folder without confirmation", async () => {
  const user = show(<WorkspaceSettings />);
  await user.click(await screen.findByRole("button", { name: "Remove · Queries" }));
  expect(change).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(change).not.toHaveBeenCalled();
});
it("inherits assigned folders for failure analysis, respecting explicit opt-out", async () => {
  const job = { assistantId: "emr-failure-analysis", job: { jobId: "run" } } as ChatSession;
  expect(selectedWorkspaces(null, ["source"])).toEqual([]);
  expect(selectedWorkspaces({ ...job, workspaceIds: [] }, ["source"])).toEqual([]);
  expect(selectedWorkspaces({ ...job, workspaceIds: ["deleted"] }, ["source"])).toEqual([]);
  const update = vi.fn();
  const user = show(<WorkspacePicker account={account} disabled={false} session={job} update={update} />);
  await user.click(await screen.findByRole("button", { name: "Workspaces 1" }));
  await user.click(screen.getByRole("checkbox"));
  expect(update).toHaveBeenCalledWith([]);
});
it("only fetches current file content when a reference is opened", async () => {
  const open = vi.fn();
  preview.mockResolvedValue({ lines: ["1: example"], startLine: 1 });
  const user = show(
    <WorkspaceS3Navigation.Provider value={open}>
      <WorkspaceFiles result={{ workspaceId: "source", matches: [{ path: "app.sql", line: 5 }] }} />
    </WorkspaceS3Navigation.Provider>
  );
  const ref = await screen.findByRole("button", { name: /app.sql/ });
  expect(preview).not.toHaveBeenCalled();
  await user.click(ref);
  expect(await screen.findByText("1: example")).toBeInTheDocument();
  expect(preview).toHaveBeenCalledWith("a", account.region, "source", "app.sql", 5);
  await user.click(screen.getByRole("button", { name: "Open in S3 Browser" }));
  expect(open).toHaveBeenCalledWith("s3://example/sql/app.sql");
});
it("prevents reads after removing the folder read permission", async () => {
  list.mockResolvedValue([{ ...sql, config: { ...sql.config, read: false } }]);
  show(<WorkspaceFiles result={{ workspaceId: "source", path: "readme.sql" }} />);
  expect(await screen.findByRole("button", { name: /readme.sql/ })).toBeDisabled();
  expect(preview).not.toHaveBeenCalled();
});
it("shows a disabled assistant's permissions and does not offer a folder selection", async () => {
  const user = show(
    <WorkspacePicker account={account} permissions={[]} session={null} update={vi.fn()} disabled={false} />
  );
  await user.click(screen.getByRole("button", { name: "Workspaces" }));
  expect(screen.getByText("Workspace tools are disabled for this assistant.")).toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("sets a default folder for one assistant in the active account and region", async () => {
  assign.mockResolvedValue([{ ...sql, config: { ...sql.config, assistantIds: ["custom"] } }]);
  const user = show(<WorkspacePicker account={account} assistant="custom" disabled={false} />);
  await user.click(await screen.findByRole("button", { name: "Workspaces" }));
  await user.click(await screen.findByRole("checkbox"));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("a", account.region, "custom", "source", true));
  expect(await screen.findByRole("button", { name: "Workspaces 1" })).toBeInTheDocument();
});

it("restores live inheritance after an explicit chat opt-out", async () => {
  const session = { assistantId: "emr-failure-analysis", scopeAccount: "a", workspaceIds: [] } as unknown as ChatSession;
  const update = vi.fn();
  const user = show(<WorkspacePicker account={account} session={session} disabled={false} update={update} />);
  await user.click(await screen.findByRole("button", { name: "Workspaces" }));
  expect(await screen.findByRole("checkbox")).not.toBeChecked();
  await user.click(screen.getByRole("button", { name: "Restore defaults" }));
  expect(update).toHaveBeenCalledWith(null);
});
