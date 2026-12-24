import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { tauriClient } from "@/services/tauriClient";
import type { S3TransferReview } from "@/types/s3Transfer";
import { getLanguagePreference, setLanguagePreference } from "@/i18n";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { writeLastS3Path } from "@/services/s3PathStorage";
import { S3BrowserPage } from "./S3BrowserPage";
import { useSessionStore } from "@/stores/sessionStore";

const refetchObjects = vi.fn();
const useS3Buckets = vi.fn();
const useS3IamUsername = vi.fn();
const useS3Objects = vi.fn();
const useS3TextObject = vi.fn();
const useSaveS3TextObject = vi.fn();
const useDeleteS3Object = vi.fn();
const useDeleteS3Prefix = vi.fn();
const useCreateS3Folder = vi.fn();
const useRenameS3Object = vi.fn();
const describePrefixDeletion = vi.fn();
const deletePrefixMutateAsync = vi.fn();
const createFolderMutateAsync = vi.fn();
const prepareS3UploadFromDisk = vi.fn();
const uploadS3ObjectFromPath = vi.fn();
const s3ObjectExists = vi.fn();
const downloadS3ObjectToDisk = vi.fn();
const deleteMutateAsync = vi.fn();
const renameMutateAsync = vi.fn();
const saveMutateAsync = vi.fn();
const toastInfo = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();
let activeAccountId = "acct-test";

vi.mock("sonner", () => ({
  toast: {
    info: (...args: unknown[]) => toastInfo(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args)
  }
}));

vi.mock("@/services/fileDownload", () => ({
  prepareS3UploadFromDisk: (...args: unknown[]) => prepareS3UploadFromDisk(...args),
  uploadS3ObjectFromPath: (...args: unknown[]) => uploadS3ObjectFromPath(...args),
  s3ObjectExists: (...args: unknown[]) => s3ObjectExists(...args),
  downloadS3ObjectToDisk: (...args: unknown[]) => downloadS3ObjectToDisk(...args)
}));

vi.mock("@/hooks/useAwsSettings", () => ({
  useActiveAwsAccount: () => ({
    data: {
      id: activeAccountId,
      name: "Test",
      region: "us-east-1",
      accessKeyIdMasked: "AKIA****",
      isActive: true
    }
  })
}));

vi.mock("@/services/s3Service", () => ({
  s3Service: {
    describePrefixDeletion: (...args: unknown[]) => describePrefixDeletion(...args)
  }
}));

vi.mock("@/hooks/useS3", () => ({
  useS3Buckets: (...args: unknown[]) => useS3Buckets(...args),
  useS3IamUsername: (...args: unknown[]) => useS3IamUsername(...args),
  useS3Objects: (...args: unknown[]) => useS3Objects(...args),
  useS3TextObject: (...args: unknown[]) => useS3TextObject(...args),
  useSaveS3TextObject: (...args: unknown[]) => useSaveS3TextObject(...args),
  useDeleteS3Object: (...args: unknown[]) => useDeleteS3Object(...args),
  useDeleteS3Prefix: (...args: unknown[]) => useDeleteS3Prefix(...args),
  useCreateS3Folder: (...args: unknown[]) => useCreateS3Folder(...args),
  useRenameS3Object: (...args: unknown[]) => useRenameS3Object(...args)
}));

vi.mock("@/components/s3/S3ObjectEditor", async () => {
  const React = await import("react");

  return {
    S3ObjectEditor: React.forwardRef<
      { focus: () => void },
      {
        value: string;
        readOnly?: boolean;
        onChange: (value: string) => void;
        onSave?: () => void;
        onFocusList?: () => void;
        onReadOnlyInput?: () => void;
      }
    >(function MockS3ObjectEditor({ value, readOnly, onChange, onSave, onFocusList, onReadOnlyInput }, ref) {
      const inputRef = React.useRef<HTMLTextAreaElement>(null);
      React.useImperativeHandle(ref, () => ({
        focus: () => inputRef.current?.focus()
      }));

      return (
        <textarea
          ref={inputRef}
          aria-label="S3 object content"
          readOnly={readOnly}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              onFocusList?.();
              return;
            }
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              onSave?.();
              return;
            }
            if (!readOnly) return;
            event.preventDefault();
            onReadOnlyInput?.();
          }}
          onPaste={(event) => {
            if (!readOnly) return;
            event.preventDefault();
            onReadOnlyInput?.();
          }}
        />
      );
    })
  };
});

function renderS3BrowserPage(props: React.ComponentProps<typeof S3BrowserPage> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <TooltipProvider delayDuration={0}>{children}</TooltipProvider>
    </QueryClientProvider>
  );
  return render(<S3BrowserPage {...props} />, { wrapper });
}

describe("S3BrowserPage", () => {
  it("moves a folder to a different bucket with a new name after review", async () => {
    const user = userEvent.setup();
    const probe = vi.spyOn(tauriClient, "probeS3Transfer").mockImplementation(async (request) => ({
      target: { bucket: request.targetBucket, key: `${request.parentPrefix}${request.name ?? "logs"}/` },
      occupied: false
    }));
    const plan: S3TransferReview = {
      id: "plan-test", owner: "123456789012", operation: "move",
      source: { bucket: "logs-bucket", key: "logs/" },
      target: { bucket: "data-bucket", key: "归档/合并/" },
      sourceRegion: "us-east-1", targetRegion: "us-west-2", total: 2, bytes: 42,
      streamBytes: 0, verification: "quick", exampleSource: "logs/stdout.log", exampleTarget: "归档/合并/stdout.log",
      settings: { versioning: null, objectLock: null, policy: null, acl: null, publicAccess: null, ownership: null, encryption: null },
      sourceVersioning: "Disabled", weakerEncryption: false, kms: false, archiveRestore: false
    };
    const review = vi.spyOn(tauriClient, "prepareS3Transfer").mockResolvedValue(plan);
    const list = vi.spyOn(tauriClient, "listS3Transfers").mockResolvedValue([]);
    const control = vi.spyOn(tauriClient, "controlS3Transfer").mockImplementation(async (request) => {
      list.mockResolvedValue([request.action === "resolveObject"
        ? { review: plan, phase: "deleting", committed: true, error: null, checked: 2, copied: 2, verified: 2, deleted: 0, skipped: 0, problem: null }
        : { review: plan, phase: "copying", committed: false, error: null, checked: 2, copied: 1, verified: 0, deleted: 0, skipped: 0, problem: null }]);
    });
    try {
      renderS3BrowserPage();
      expect(screen.queryByRole("button", { name: /S3 transfers/ })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Actions for logs/" }));
      await user.click(screen.getByRole("menuitem", { name: "Move to…" }));
      const picker = screen.getByRole("dialog", { name: "Move S3 folder" });
      expect(within(picker).getByRole("button", { name: "logs/" })).toBeDisabled();
      expect(within(picker).getByRole("checkbox", { name: "Detailed verification" })).not.toBeChecked();
      await user.click(within(picker).getByRole("button", { name: "Buckets" }));
      await user.click(within(picker).getByRole("button", { name: "data-bucket" }));
      await user.click(within(picker).getByRole("button", { name: "Create folder" }));
      await user.type(within(picker).getByRole("textbox", { name: "New subfolder name" }), "归档");
      await user.click(within(picker).getByRole("button", { name: "Select new folder" }));
      const name = within(picker).getByRole("textbox", { name: "Folder name" });
      await user.clear(name);
      await user.type(name, "合并");
      const preview = within(picker).getByRole("button", { name: "Review move" });
      await waitFor(() => expect(preview).toBeEnabled());
      await user.click(preview);
      expect(review).toHaveBeenCalledWith(expect.objectContaining({
        operation: "move", source: { bucket: "logs-bucket", key: "logs/" },
        targetBucket: "data-bucket", parentPrefix: "归档/", name: "合并", detailedVerification: false
      }));
      expect(await within(picker).findByText("Cross-region transfers can incur data transfer charges.")).toBeVisible();
      expect(control).not.toHaveBeenCalled();
      await user.click(within(picker).getByRole("button", { name: "Confirm move" }));
      expect(control).toHaveBeenCalledWith({ accountId: "acct-test", id: "plan-test", action: "start" });

      const status = await screen.findByRole("region", { name: "Active S3 transfers" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(within(status).getByText("Copying objects")).toBeVisible();
      expect(within(status).getByRole("progressbar", { name: "Object copy progress" }))
        .toHaveAttribute("aria-valuetext", "1 of 2 copied");

      expect(status.closest("header")).toContainElement(screen.getByRole("button", { name: "S3 transfers (1)" }));
      list.mockResolvedValue([{
        review: plan, phase: "waitingObject", committed: false, error: null, checked: 2, copied: 1, verified: 0, deleted: 0, skipped: 0,
        problem: { id: "conflict-test", source: "logs/stdout.log", target: "归档/合并/stdout.log",
          message: "The destination exists with different content.", destination: { snapshot: { size: 42 } } }
      }]);
      const taskDialog = await screen.findByRole("dialog", { name: "S3 transfers" }, { timeout: 2500 });
      await user.click(within(taskDialog).getByRole("checkbox", { name: "Apply to remaining name conflicts in this task" }));
      await user.click(within(taskDialog).getByRole("button", { name: "Overwrite" }));
      expect(control).toHaveBeenLastCalledWith({
        accountId: "acct-test", id: "plan-test", action: "resolveObject",
        resolution: { problemId: "conflict-test", decision: "overwrite", applyToRemaining: true }
      });
      await user.keyboard("{Escape}");
      const deletion = await within(status).findByRole("progressbar", { name: "Source deletion progress" }, { timeout: 2500 });
      expect(deletion).toHaveAttribute("aria-valuetext", "0 of 2 deleted");
      list.mockResolvedValue([{
        review: plan, phase: "completedWithSkips", committed: true, error: null,
        checked: 2, copied: 1, verified: 1, deleted: 1, skipped: 1, problem: null
      }]);
      await waitFor(() => expect(screen.queryByRole("button", { name: /S3 transfers/ })).not.toBeInTheDocument(), { timeout: 2500 });
      expect(toastInfo).toHaveBeenCalledWith("1 skipped. Source objects were kept.", expect.objectContaining({
        action: expect.objectContaining({ label: "Task details" })
      }));
    } finally {
      probe.mockRestore();
      review.mockRestore();
      control.mockRestore();
      list.mockRestore();
    }
  });

  it("sends detailed verification when the user opts in for a folder rename", async () => {
    const user = userEvent.setup();
    const probe = vi.spyOn(tauriClient, "probeS3Transfer").mockResolvedValue({
      target: { bucket: "logs-bucket", key: "logs-archive/" }, occupied: false
    });
    const prepare = vi.spyOn(tauriClient, "prepareS3Transfer").mockRejectedValue(new Error("test preview"));
    try {
      renderS3BrowserPage();
      await user.click(screen.getByRole("button", { name: "Actions for logs/" }));
      await user.click(screen.getByRole("menuitem", { name: "Rename…" }));
      const picker = screen.getByRole("dialog", { name: "Rename S3 folder" });
      const name = within(picker).getByRole("textbox", { name: "New folder name" });
      await user.type(name, "-archive");
      await user.click(within(picker).getByRole("checkbox", { name: "Detailed verification" }));
      const button = within(picker).getByRole("button", { name: "Review rename" });
      await waitFor(() => expect(button).toBeEnabled());
      await user.click(button);
      expect(prepare).toHaveBeenCalledWith(expect.objectContaining({
        operation: "rename", name: "logs-archive", detailedVerification: true
      }));
    } finally {
      probe.mockRestore();
      prepare.mockRestore();
    }
  });

  it("offers Keep both for a copy into the file's current folder", async () => {
    const user = userEvent.setup();
    const probe = vi.spyOn(tauriClient, "probeS3Transfer").mockImplementation(async (request) => ({
      target: { bucket: request.targetBucket, key: request.keepBoth ? "readme (1).txt" : "readme.txt" },
      occupied: !request.keepBoth
    }));
    try {
      renderS3BrowserPage();
      await user.click(screen.getByRole("button", { name: "Actions for readme.txt" }));
      await user.click(screen.getByRole("menuitem", { name: "Copy to…" }));
      const picker = screen.getByRole("dialog", { name: "Copy S3 file" });
      const keepBoth = await within(picker).findByRole("button", { name: "Keep both" });
      expect(within(picker).getByRole("button", { name: "Review copy" })).toBeEnabled();
      await user.click(keepBoth);
      expect(await within(picker).findByTitle("s3://logs-bucket/readme (1).txt")).toBeVisible();
      expect(within(picker).getByRole("button", { name: "Review copy" })).toBeEnabled();
    } finally {
      probe.mockRestore();
    }
  });

  it("validates the same-name folder rename in Chinese and dismisses it on Escape without moving focus to the trigger", async () => {
    const language = getLanguagePreference();
    setLanguagePreference("zh");
    const user = userEvent.setup();
    const probe = vi.spyOn(tauriClient, "probeS3Transfer");
    const view = renderS3BrowserPage();
    try {
      const trigger = screen.getByRole("button", { name: "logs/ 的操作" });
      await user.click(trigger);
      await user.click(screen.getByRole("menuitem", { name: "重命名…" }));
      const picker = screen.getByRole("dialog", { name: "重命名 S3 目录" });
      const name = within(picker).getByRole("textbox", { name: "新目录名" });
      expect(name).toHaveFocus();
      expect(name).toHaveValue("logs");
      expect(within(picker).queryByText("请输入与原目录不同的名称。")).not.toBeInTheDocument();
      expect(within(picker).getByRole("button", { name: "预览重命名" })).toBeDisabled();
      expect(probe).not.toHaveBeenCalled();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await waitFor(() => expect(document.body).toHaveFocus());
    } finally {
      probe.mockRestore();
      view.unmount();
      setLanguagePreference(language);
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useS3IamUsername.mockReturnValue({ data: "Alice", isFetching: false });
    activeAccountId = "acct-test";
    useSessionStore.setState({
      selectedS3Bucket: undefined,
      selectedS3Prefix: undefined
    });
    useS3Buckets.mockReturnValue({
      data: [
        { name: "logs-bucket", createdAt: "2026-06-10T00:00:00Z" },
        { name: "data-bucket", createdAt: "2026-06-10T00:00:00Z" }
      ],
      isLoading: false,
      isSuccess: true,
      error: null
    });
    useS3Objects.mockImplementation((bucket?: string, prefix?: string) => ({
      data: objectsFor(bucket, prefix),
      isLoading: false,
      error: null,
      refetch: refetchObjects
    }));
    useS3TextObject.mockImplementation((bucket?: string, key?: string) => ({
      data:
        bucket && key
          ? {
              bucket,
              key,
              content: "hello",
              etag: "abc123",
              lastModified: "2026-06-10T03:20:35Z"
            }
          : undefined,
      isLoading: false,
      error: null
    }));
    useSaveS3TextObject.mockReturnValue({ mutateAsync: saveMutateAsync, isPending: false });
    useDeleteS3Object.mockReturnValue({ mutateAsync: deleteMutateAsync, isPending: false });
    useDeleteS3Prefix.mockReturnValue({ mutateAsync: deletePrefixMutateAsync, isPending: false });
    useCreateS3Folder.mockReturnValue({ mutateAsync: createFolderMutateAsync, isPending: false });
    useRenameS3Object.mockReturnValue({ mutateAsync: renameMutateAsync, isPending: false });
    deleteMutateAsync.mockResolvedValue(undefined);
    deletePrefixMutateAsync.mockResolvedValue(undefined);
    createFolderMutateAsync.mockResolvedValue({
      bucket: "logs-bucket",
      key: "reports/",
      kind: "folder",
      size: 0
    });
    describePrefixDeletion.mockResolvedValue({
      prefix: "logs/",
      fileCount: 2,
      folderCount: 1,
      totalObjectCount: 4,
      totalBytes: 4096,
      truncated: false
    });
    saveMutateAsync.mockImplementation(async (object) => object);
    renameMutateAsync.mockResolvedValue({
      bucket: "logs-bucket",
      key: "notes.txt",
      kind: "file",
      size: 10
    });
    uploadS3ObjectFromPath.mockResolvedValue(undefined);
    prepareS3UploadFromDisk.mockResolvedValue(undefined);
    s3ObjectExists.mockResolvedValue(false);
    downloadS3ObjectToDisk.mockResolvedValue(undefined);
  });

  it("opens the exact object from an account-scoped S3 intent", async () => {
    const onConsumeObjectIntent = vi.fn();
    const objectIntent = {
      accountId: "acct-test",
      bucket: "logs-bucket",
      prefix: "logs/",
      key: "logs/stdout.log"
    };
    renderS3BrowserPage({ objectIntent, onConsumeObjectIntent });

    expect(
      within(screen.getByRole("region", { name: "Selected S3 object" })).getByText("stdout.log")
    ).toBeInTheDocument();
    expect(useS3TextObject).not.toHaveBeenCalledWith("logs-bucket", "logs/stdout.log");
    expect(onConsumeObjectIntent).toHaveBeenCalledWith(objectIntent);
  });

  it.each(["zz-script.py", "application.properties"])("finds linked %s beyond the initial folder page", async (file) => {
    const objectIntent = {
      accountId: "acct-test",
      bucket: "logs-bucket",
      prefix: "logs/",
      key: `logs/${file}`
    };
    useS3Objects.mockImplementation((bucket?: string, prefix?: string) => ({
      data:
        prefix === objectIntent.key
          ? [{ bucket, key: objectIntent.key, kind: "file", size: 42 }]
          : objectsFor(bucket, prefix),
      isLoading: false,
      error: null
    }));
    renderS3BrowserPage({ objectIntent });
    await waitFor(() => expect(useS3TextObject).toHaveBeenCalledWith("logs-bucket", `logs/${file}`));
  });

  it("selects an S3 path through the browse dialog", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    expect(screen.queryByPlaceholderText(/Bucket name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open Bucket/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "logs-bucket" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "s3://logs-bucket/" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "s3://logs-bucket/" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Browse S3 path$/i }));

    const dialog = screen.getByRole("dialog", { name: /Select S3 path/i });
    expect(within(dialog).queryByRole("checkbox", { name: /Append AWS username/i })).not.toBeInTheDocument();

    const pathInput = within(dialog).getByPlaceholderText("bucket/folder/");
    await user.clear(pathInput);
    await user.type(pathInput, "data-bucket/");
    await user.click(within(dialog).getByRole("button", { name: /^Use path$/i }));

    expectActiveListing("data-bucket", "");
    expect(screen.getByRole("navigation", { name: "s3://data-bucket/" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /Select S3 path/i })).not.toBeInTheDocument();
  });

  it("restores the cached S3 path when switching AWS accounts", () => {
    writeLastS3Path("acct-a", "logs-bucket", "logs/");
    writeLastS3Path("acct-b", "data-bucket", "archive/");

    activeAccountId = "acct-a";
    const view = renderS3BrowserPage();
    expectActiveListing("logs-bucket", "logs/");
    expect(screen.getByRole("navigation", { name: "s3://logs-bucket/logs/" })).toBeInTheDocument();

    activeAccountId = "acct-b";
    view.rerender(
      <TooltipProvider>
        <S3BrowserPage />
      </TooltipProvider>
    );

    expectActiveListing("data-bucket", "archive/");
    expect(screen.getByRole("navigation", { name: "s3://data-bucket/archive/" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("emr-eks:last-s3-path:acct-b")!)).toEqual({
      bucket: "data-bucket",
      prefix: "archive/"
    });
  });

  it("remembers the last valid S3 path when the page is opened again", () => {
    localStorage.setItem(
      "emr-eks:last-s3-path:acct-test",
      JSON.stringify({ bucket: "logs-bucket", prefix: "logs/" })
    );

    renderS3BrowserPage();

    expectActiveListing("logs-bucket", "logs/");
    expect(screen.getByRole("navigation", { name: "s3://logs-bucket/logs/" })).toBeInTheDocument();
  });

  it("compacts long displayed paths to the nearest parent levels", () => {
    localStorage.setItem(
      "emr-eks:last-s3-path:acct-test",
      JSON.stringify({ bucket: "logs-bucket", prefix: "year/month/day/run/" })
    );

    renderS3BrowserPage();

    expect(screen.getByRole("button", { name: "Parent folders" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "run" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "s3://logs-bucket/.../day/run/" })).not.toBeInTheDocument();
    expect(screen.queryByText("s3://logs-bucket/year/month/day/run/")).not.toBeInTheDocument();
  });

  it("shows only current directory entries, drills into folders, and goes up", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    expect(within(browser).getByRole("button", { name: /^logs\/$/i })).toBeInTheDocument();
    expect(within(browser).getByRole("button", { name: "readme.txt" })).toBeInTheDocument();
    expect(screen.queryByText("logs/readme.txt")).not.toBeInTheDocument();

    await user.dblClick(within(browser).getByRole("button", { name: /^logs\/$/i }));

    expectActiveListing("logs-bucket", "logs/");
    expect(screen.getByRole("navigation", { name: "s3://logs-bucket/logs/" })).toBeInTheDocument();
    expect(within(browser).getByRole("button", { name: /^app\/$/i })).toBeInTheDocument();
    expect(within(browser).getByRole("button", { name: "stdout.log" })).toBeInTheDocument();
    expect(screen.queryByText("logs/stdout.log")).not.toBeInTheDocument();

    const upButton = screen.getByRole("button", { name: /^Up$/i });
    expect(upButton).not.toHaveTextContent(/Up/i);
    await user.click(upButton);

    expectActiveListing("logs-bucket", "");
    expect(screen.getByRole("navigation", { name: "s3://logs-bucket/" })).toBeInTheDocument();
  });

  it("supports keyboard navigation in the object list", () => {
    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    browser.focus();

    fireEvent.keyDown(browser, { key: "ArrowDown" });
    // Default sort is newest-first, so after the leading folder the first file
    // is archive.zip (04:20), ahead of readme.txt (03:20).
    expect(screen.getByRole("region", { name: /Selected S3 object/i })).toHaveTextContent("archive.zip");

    fireEvent.keyDown(browser, { key: "ArrowUp" });
    expect(screen.getByRole("region", { name: /Selected S3 object/i })).toHaveTextContent("logs/");

    fireEvent.keyDown(browser, { key: "Enter" });
    expectActiveListing("logs-bucket", "logs/");
    expect(screen.getByRole("navigation", { name: "s3://logs-bucket/logs/" })).toBeInTheDocument();

    fireEvent.keyDown(browser, { key: "Escape" });
    expectActiveListing("logs-bucket", "");
    expect(screen.getByRole("navigation", { name: "s3://logs-bucket/" })).toBeInTheDocument();
  });

  it("focuses the object list by default and switches between list and editor with left/right arrows", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await waitFor(() => expect(browser).toHaveFocus());

    await user.click(within(browser).getByRole("button", { name: "readme.txt" }));
    fireEvent.keyDown(browser, { key: "ArrowRight" });
    expect(screen.getByRole("textbox", { name: /S3 object content/i })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("textbox", { name: /S3 object content/i }), { key: "ArrowLeft" });
    expect(browser).toHaveFocus();
  });

  it("saves the editable selected file with Cmd/Ctrl+S from the editor and shows save status", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.click(within(browser).getByRole("button", { name: "readme.txt" }));

    const editor = screen.getByRole("textbox", { name: /S3 object content/i });
    fireEvent.change(editor, { target: { value: "updated" } });
    fireEvent.keyDown(editor, { key: "s", metaKey: true, ctrlKey: true });

    await waitFor(() =>
      expect(saveMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          key: "readme.txt",
          content: "updated"
        })
      )
    );
    expect(toastSuccess).toHaveBeenCalledWith("Saved readme.txt");
  });

  it("does not show a read-only prompt when a selected directory receives editor key input", () => {
    renderS3BrowserPage();

    expect(screen.getByRole("button", { name: "Open folder" })).toBeInTheDocument();

    expect(toastError).not.toHaveBeenCalledWith("File type is read-only.");
  });

  it("uploads and downloads objects through native file dialogs", async () => {
    const user = userEvent.setup();
    prepareS3UploadFromDisk.mockResolvedValue({
      localPath: "/tmp/upload.txt",
      fileName: "upload.txt",
      key: "upload.txt",
      bucket: "logs-bucket",
      totalBytes: 12,
      exists: false
    });
    uploadS3ObjectFromPath.mockResolvedValue({
      bucket: "logs-bucket",
      key: "upload.txt",
      kind: "file",
      size: 12
    });
    downloadS3ObjectToDisk.mockResolvedValue("/tmp/readme.txt");

    renderS3BrowserPage();

    await user.click(screen.getByRole("button", { name: /^Upload$/i }));
    expect(prepareS3UploadFromDisk).toHaveBeenCalledWith("logs-bucket", "");
    expect(uploadS3ObjectFromPath).toHaveBeenCalledWith({
      bucket: "logs-bucket",
      key: "upload.txt",
      localPath: "/tmp/upload.txt"
    });
    expect(toastSuccess).toHaveBeenCalledWith("Uploaded upload.txt");
    expect(screen.queryByRole("progressbar", { name: /Upload progress/i })).not.toBeInTheDocument();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.click(within(browser).getByRole("button", { name: "readme.txt" }));
    await user.click(screen.getByRole("button", { name: /^Download$/i }));

    expect(downloadS3ObjectToDisk).toHaveBeenCalledWith("logs-bucket", "readme.txt");
  });

  it("keeps large upload progress inside the toolbar until completion", async () => {
    const user = userEvent.setup();
    prepareS3UploadFromDisk.mockResolvedValue({
      localPath: "/tmp/big.bin",
      fileName: "big.bin",
      key: "big.bin",
      bucket: "logs-bucket",
      totalBytes: 20_000_000,
      exists: false
    });
    let resolveUpload: (value: unknown) => void = () => undefined;
    uploadS3ObjectFromPath.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        })
    );

    renderS3BrowserPage();
    await user.click(screen.getByRole("button", { name: /^Upload$/i }));

    expect(await screen.findByRole("button", { name: /Uploading 0%/i })).toBeDisabled();
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("progressbar", { name: /Upload progress/i })).toHaveAttribute("aria-valuenow", "0");
    expect(header.getByTitle("big.bin")).toHaveTextContent("Preparing · big.bin");
    expect(header.getByText("0 B / 19.1 MB")).toBeInTheDocument();

    resolveUpload({
      bucket: "logs-bucket",
      key: "big.bin",
      kind: "file",
      size: 20_000_000
    });

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalledWith("Uploaded big.bin");
    });
    await waitFor(() => {
      expect(screen.queryByRole("progressbar", { name: /Upload progress/i })).not.toBeInTheDocument();
    });
  });

  it("shows a toast when upload is canceled", async () => {
    const user = userEvent.setup();
    prepareS3UploadFromDisk.mockResolvedValue(undefined);

    renderS3BrowserPage();

    await user.click(screen.getByRole("button", { name: /^Upload$/i }));

    expect(toastInfo).toHaveBeenCalledWith("Upload canceled.");
    expect(uploadS3ObjectFromPath).not.toHaveBeenCalled();
  });

  it("prompts to overwrite or rename when the destination object already exists", async () => {
    const user = userEvent.setup();
    prepareS3UploadFromDisk.mockResolvedValue({
      localPath: "/tmp/readme.txt",
      fileName: "readme.txt",
      key: "readme.txt",
      bucket: "logs-bucket",
      totalBytes: 20,
      exists: true,
      suggestedFileName: "readme (1).txt"
    });
    uploadS3ObjectFromPath.mockResolvedValue({
      bucket: "logs-bucket",
      key: "readme.txt",
      kind: "file",
      size: 20
    });

    renderS3BrowserPage();
    await user.click(screen.getByRole("button", { name: /^Upload$/i }));

    expect(await screen.findByRole("heading", { name: /Object already exists/i })).toBeInTheDocument();
    expect(screen.getByDisplayValue("readme (1).txt")).toBeInTheDocument();
    expect(uploadS3ObjectFromPath).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /^Overwrite$/i }));

    await waitFor(() => {
      expect(uploadS3ObjectFromPath).toHaveBeenCalledWith({
        bucket: "logs-bucket",
        key: "readme.txt",
        localPath: "/tmp/readme.txt"
      });
    });
    expect(toastSuccess).toHaveBeenCalledWith("Uploaded readme.txt");
  });

  it("cancels a conflicting upload without uploading", async () => {
    const user = userEvent.setup();
    prepareS3UploadFromDisk.mockResolvedValue({
      localPath: "/tmp/readme.txt",
      fileName: "readme.txt",
      key: "readme.txt",
      bucket: "logs-bucket",
      totalBytes: 20,
      exists: true,
      suggestedFileName: "readme (1).txt"
    });

    renderS3BrowserPage();
    await user.click(screen.getByRole("button", { name: /^Upload$/i }));
    expect(await screen.findByRole("heading", { name: /Object already exists/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));

    expect(toastInfo).toHaveBeenCalledWith("Upload canceled.");
    expect(uploadS3ObjectFromPath).not.toHaveBeenCalled();
  });

  it("renames a conflicting upload to the suggested file name", async () => {
    const user = userEvent.setup();
    prepareS3UploadFromDisk.mockResolvedValue({
      localPath: "/tmp/readme.txt",
      fileName: "readme.txt",
      key: "readme.txt",
      bucket: "logs-bucket",
      totalBytes: 20,
      exists: true,
      suggestedFileName: "readme (1).txt"
    });
    s3ObjectExists.mockResolvedValue(false);
    uploadS3ObjectFromPath.mockResolvedValue({
      bucket: "logs-bucket",
      key: "readme (1).txt",
      kind: "file",
      size: 20
    });

    renderS3BrowserPage();
    await user.click(screen.getByRole("button", { name: /^Upload$/i }));
    expect(await screen.findByDisplayValue("readme (1).txt")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Rename & upload/i }));

    await waitFor(() => {
      expect(s3ObjectExists).toHaveBeenCalledWith("logs-bucket", "readme (1).txt");
      expect(uploadS3ObjectFromPath).toHaveBeenCalledWith({
        bucket: "logs-bucket",
        key: "readme (1).txt",
        localPath: "/tmp/readme.txt"
      });
    });
    expect(toastSuccess).toHaveBeenCalledWith("Uploaded readme (1).txt");
  });

  it("copies the selected object path from the preview header", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText }
    });

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.click(within(browser).getByRole("button", { name: "readme.txt" }));

    const preview = screen.getByRole("region", { name: /Selected S3 object/i });
    await user.click(within(preview).getByRole("button", { name: /^Copy S3 path$/i }));

    expect(writeText).toHaveBeenCalledWith("s3://logs-bucket/readme.txt");
    expect(within(browser).queryByRole("button", { name: /^Copy S3 path$/i })).not.toBeInTheDocument();
  });

  it("shows file size and last modified in the left object list", () => {
    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    expect(within(browser).getByText(/10 B · 2026-06-10/)).toBeInTheDocument();
    expect(within(browser).getByText(/1\.0 KB · 2026-06-10/)).toBeInTheDocument();
  });

  it("shows selected file properties behind an info control in the right preview header", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.click(within(browser).getByRole("button", { name: "readme.txt" }));

    const preview = screen.getByRole("region", { name: /Selected S3 object/i });
    expect(within(preview).queryByRole("button", { name: "s3://logs-bucket/readme.txt" })).not.toBeInTheDocument();
    expect(within(preview).getByRole("button", { name: /^Copy S3 path$/i })).toBeInTheDocument();
    expect(within(preview).queryByText("Size")).not.toBeInTheDocument();
    expect(within(preview).queryByText("ETag")).not.toBeInTheDocument();

    const details = within(preview).getByRole("button", { name: /^Object details$/i });
    await user.click(details);

    expect(await screen.findByText("Size")).toBeInTheDocument();
    expect(screen.getByText("10 B")).toBeInTheDocument();
    expect(screen.getByText("Last modified")).toBeInTheDocument();
    expect(screen.getByText("ETag")).toBeInTheDocument();
    expect(screen.getByText("abc123")).toBeInTheDocument();
  });

  it("marks read-only files with a gray name and lock beside the filename", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.click(within(browser).getByRole("button", { name: "archive.zip" }));

    const preview = screen.getByRole("region", { name: /Selected S3 object/i });
    const title = within(preview).getByText("archive.zip");
    expect(title).toHaveClass("text-muted-foreground");
    expect(within(preview).getByLabelText("Object is read-only")).toBeInTheDocument();
    expect(screen.queryByText("File type is read-only.")).not.toBeInTheDocument();
    expect(within(preview).queryByText(/Preview the selected object content/i)).not.toBeInTheDocument();

    expect(within(preview).queryByRole("textbox")).not.toBeInTheDocument();

    expect(useS3TextObject).not.toHaveBeenCalledWith("logs-bucket", "archive.zip");
  });

  it("confirms delete in a dialog before removing the object", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.click(within(browser).getByRole("button", { name: "readme.txt" }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: /^Delete$/i }));

    const dialog = screen.getByRole("dialog", { name: /Delete S3 object/i });
    await user.click(within(dialog).getByRole("button", { name: /^Delete$/i }));

    expect(deleteMutateAsync).toHaveBeenCalledWith({ bucket: "logs-bucket", key: "readme.txt" });
    expect(refetchObjects).toHaveBeenCalled();
  });

  it("creates the IAM user's folder in a manually selected bucket without bucket listing", async () => {
    const user = userEvent.setup();
    useS3Buckets.mockReturnValue({ error: new Error("AccessDenied"), isSuccess: false });
    useS3Objects.mockReturnValue({ error: new Error("AccessDenied") });
    createFolderMutateAsync.mockResolvedValue({
      bucket: "logs-bucket",
      key: "users/Alice/",
      kind: "folder",
      size: 0
    });

    renderS3BrowserPage();

    await user.click(screen.getByRole("button", { name: /^Browse S3 path$/i }));
    const picker = within(screen.getByRole("dialog", { name: /Select S3 path/i }));
    await user.type(picker.getByPlaceholderText("bucket/folder/"), "s3://logs-bucket/");
    await user.click(picker.getByRole("button", { name: /^Use path$/i }));
    await user.click(screen.getByRole("button", { name: /^Create folder$/i }));
    const dialog = within(screen.getByRole("dialog", { name: /Create folder/i }));
    const checkbox = dialog.getByRole("checkbox", { name: /Append AWS username/i });
    expect(checkbox).not.toBeChecked();
    expect(useS3IamUsername).not.toHaveBeenCalledWith(true);
    await user.type(dialog.getByRole("textbox", { name: /Relative folder path/i }), "users");
    expect(dialog.getByText("s3://logs-bucket/users/")).toBeInTheDocument();
    await user.click(checkbox);
    expect(useS3IamUsername).toHaveBeenLastCalledWith(true);
    expect(dialog.getByText("s3://logs-bucket/users/Alice/")).toBeInTheDocument();
    expect(dialog.queryByText(/\$\{aws:username\}/)).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: /^Create$/i }));

    expect(createFolderMutateAsync).toHaveBeenCalledWith({
      bucket: "logs-bucket",
      parentPrefix: "",
      folderName: "users",
      appendAwsUsername: true
    });
    expect(toastSuccess).toHaveBeenCalledWith("Created users/Alice/");
  });

  it("creates a multi-level folder without appending the username when unchecked", async () => {
    const user = userEvent.setup();
    createFolderMutateAsync.mockResolvedValue({
      bucket: "logs-bucket",
      key: "team/reports/",
      kind: "folder",
      size: 0
    });

    renderS3BrowserPage();

    await user.click(screen.getByRole("button", { name: /^Create folder$/i }));
    const dialog = within(screen.getByRole("dialog", { name: /Create folder/i }));
    await user.type(dialog.getByRole("textbox", { name: /Relative folder path/i }), "team/reports/");
    await user.click(dialog.getByRole("button", { name: /^Create$/i }));

    expect(createFolderMutateAsync).toHaveBeenCalledWith({
      bucket: "logs-bucket",
      parentPrefix: "",
      folderName: "team/reports/",
      appendAwsUsername: false
    });
    expect(toastSuccess).toHaveBeenCalledWith("Created team/reports/");
  });

  it("rejects creating a folder that already exists", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    await user.click(screen.getByRole("button", { name: /^Create folder$/i }));
    const dialog = within(screen.getByRole("dialog", { name: /Create folder/i }));
    await user.type(dialog.getByRole("textbox", { name: /Relative folder path/i }), "logs");
    await user.click(dialog.getByRole("button", { name: /^Create$/i }));

    expect(createFolderMutateAsync).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith('Folder "logs/" already exists.');
  });

  it("waits for the IAM username before creating and allows opting out", async () => {
    const user = userEvent.setup();
    useS3IamUsername.mockReturnValue({ isFetching: true });
    renderS3BrowserPage();

    await user.click(screen.getByRole("button", { name: /^Create folder$/i }));
    const dialog = within(screen.getByRole("dialog", { name: /Create folder/i }));
    const checkbox = dialog.getByRole("checkbox", { name: /Append AWS username/i });
    const submit = dialog.getByRole("button", { name: /^Create$/i });
    await user.type(dialog.getByRole("textbox", { name: /Relative folder path/i }), "users");
    await user.click(checkbox);
    expect(dialog.getByRole("status")).toHaveTextContent("Resolving AWS username…");
    expect(submit).toBeDisabled();

    await user.click(checkbox);
    expect(dialog.getByText("s3://logs-bucket/users/")).toBeInTheDocument();
    expect(submit).toBeEnabled();
  });

  it("shows folder deletion summary before deleting a non-empty directory", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.click(within(browser).getByRole("button", { name: /^logs\/$/i }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: /^Delete$/i }));

    expect(describePrefixDeletion).toHaveBeenCalledWith("acct-test", "logs-bucket", "logs/");
    expect(await screen.findByText("Expected deletion summary")).toBeInTheDocument();
    expect(screen.getByText("Files: 2")).toBeInTheDocument();
    expect(screen.getByText("Subfolders: 1")).toBeInTheDocument();

    await user.click(
      within(screen.getByRole("dialog", { name: /Delete S3 folder/i })).getByRole("button", { name: /^Delete$/i })
    );

    expect(deletePrefixMutateAsync).toHaveBeenCalledWith({ bucket: "logs-bucket", key: "logs/" });
  });

  it("shows actionable guidance when bucket listing fails with an AWS permission error", () => {
    useS3Buckets.mockReturnValue({
      data: undefined,
      isLoading: false,
      isSuccess: false,
      error: {
        kind: "aws",
        code: "AccessDenied",
        service: "s3",
        message: "service error"
      }
    });

    renderS3BrowserPage();

    expect(
      screen.getByText(/Access denied when listing S3 buckets\. Grant s3:ListAllMyBuckets/i)
    ).toBeInTheDocument();
  });

  it("shows actionable guidance when object listing fails with the current bucket", () => {
    useS3Buckets.mockReturnValue({
      data: [{ name: "logs-bucket", createdAt: "2026-06-10T00:00:00Z" }],
      isLoading: false,
      isSuccess: true,
      error: null
    });
    useS3Objects.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: {
        kind: "aws",
        code: "AccessDenied",
        service: "s3",
        message: "service error"
      },
      refetch: refetchObjects
    });

    renderS3BrowserPage();

    expect(screen.getByText(/Access denied when listing objects in s3:\/\/logs-bucket\//i)).toBeInTheDocument();
  });

  it("filters the loaded folder and keeps drafts when switching files", async () => {
    const user = userEvent.setup();
    renderS3BrowserPage();
    const list = screen.getByRole("navigation", { name: "S3 objects" });
    fireEvent.keyDown(list, { key: "f", metaKey: true });
    const filter = screen.getByRole("textbox", { name: "Filter loaded items" });
    expect(filter).toHaveFocus();
    await user.type(filter, "README");
    expect(within(list).queryByText("archive.zip")).not.toBeInTheDocument();
    await user.keyboard("{Enter}{Enter}");
    const editor = screen.getByRole("textbox", { name: "S3 object content" });
    expect(editor).toHaveFocus();
    fireEvent.change(editor, { target: { value: "local draft" } });
    await user.click(screen.getByRole("button", { name: "Clear filter" }));
    await user.click(within(list).getByText("archive.zip"));
    await user.click(within(list).getByText("readme.txt"));
    expect(screen.getByRole("textbox", { name: "S3 object content" })).toHaveValue("local draft");
  });

  it("navigates by keyboard path and breadcrumb, and refreshes only on demand", async () => {
    const user = userEvent.setup();
    renderS3BrowserPage();
    fireEvent.keyDown(screen.getByRole("navigation", { name: "S3 objects" }), { key: "l", ctrlKey: true });
    const path = screen.getByRole("textbox", { name: "Edit S3 path" });
    await user.clear(path);
    await user.type(path, "s3://logs-bucket/logs/{Enter}");
    expectActiveListing("logs-bucket", "logs/");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(refetchObjects).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "logs-bucket" }));
    expectActiveListing("logs-bucket", "");
  });

  it("opens the row context menu and navigates actions without opening the file", async () => {
    const user = userEvent.setup();
    renderS3BrowserPage();
    const row = screen.getByRole("button", { name: "readme.txt" });
    fireEvent.contextMenu(row, { clientX: 100, clientY: 100 });
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Copy to…" })).toBeVisible();
    await user.keyboard("{Home}{ArrowDown}{Enter}");
    expect(downloadS3ObjectToDisk).toHaveBeenCalledWith("logs-bucket", "readme.txt");
    expect(useS3TextObject).not.toHaveBeenCalledWith("logs-bucket", "readme.txt");
  });

  it("opens folder rename with F2, selects the name and previews on Enter", async () => {
    const user = userEvent.setup();
    const probe = vi.spyOn(tauriClient, "probeS3Transfer").mockResolvedValue({
      target: { bucket: "logs-bucket", key: "backup/" }, occupied: false
    });
    const prepare = vi.spyOn(tauriClient, "prepareS3Transfer").mockRejectedValue(new Error("test preview"));
    try {
      renderS3BrowserPage();
      await user.click(screen.getByRole("button", { name: "logs/" }));
      await user.keyboard("{F2}");
      const name = screen.getByRole("textbox", { name: "New folder name" });
      expect(name).toHaveValue("logs");
      await user.keyboard("backup");
      expect(name).toHaveValue("backup");
      await waitFor(() => expect(screen.getByRole("button", { name: "Review rename" })).toBeEnabled());
      await user.keyboard("{Enter}");
      await waitFor(() => expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ name: "backup" })));
    } finally {
      probe.mockRestore();
      prepare.mockRestore();
    }
  });

  it("targets a row without opening its file and isolates rename keystrokes", async () => {
    const user = userEvent.setup();
    renderS3BrowserPage();
    await user.click(screen.getByRole("button", { name: "Actions for readme.txt" }));
    await user.click(screen.getByRole("menuitem", { name: "Download" }));
    expect(downloadS3ObjectToDisk).toHaveBeenCalledWith("logs-bucket", "readme.txt");
    expect(useS3TextObject).not.toHaveBeenCalledWith("logs-bucket", "readme.txt");
    await user.click(screen.getByRole("button", { name: "readme.txt" }));
    await user.keyboard("{F2}{Backspace}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(renameMutateAsync).not.toHaveBeenCalled();
  });

  it("remembers the preferred pane width and resets it on double click", () => {
    const page = renderS3BrowserPage();
    const divider = screen.getByRole("separator");
    const width = Number(divider.getAttribute("aria-valuenow"));
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    page.unmount();
    renderS3BrowserPage();
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", String(width + 16));
    fireEvent.doubleClick(screen.getByRole("separator"));
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", String(width));
  });

  it("renames a file after double clicking its name", async () => {
    const user = userEvent.setup();

    renderS3BrowserPage();

    const browser = screen.getByRole("navigation", { name: /S3 objects/i });
    await user.dblClick(within(browser).getByRole("button", { name: "readme.txt" }));
    const renameInput = screen.getByDisplayValue("readme.txt");
    await user.clear(renameInput);
    await user.type(renameInput, "notes.txt");
    await user.keyboard("{Enter}");

    expect(renameMutateAsync).toHaveBeenCalledWith({
      bucket: "logs-bucket",
      sourceKey: "readme.txt",
      destinationKey: "notes.txt"
    });
  });
});

function expectActiveListing(bucket: string, prefix: string) {
  const lastRequest = useS3Objects.mock.calls.filter(([requestedBucket]) => Boolean(requestedBucket)).at(-1);
  expect(lastRequest).toEqual([bucket, prefix]);
}

function objectsFor(bucket?: string, prefix?: string) {
  if (bucket === "logs-bucket" && prefix === "year/month/day/run/") {
    return [{ bucket, key: "year/month/day/run/stdout.log", kind: "file", size: 42 }];
  }

  if (bucket === "data-bucket") {
    return [{ bucket, key: "dataset.csv", kind: "file", size: 120 }];
  }

  if (bucket === "logs-bucket" && prefix === "logs/") {
    return [
      { bucket, key: "logs/app/", kind: "folder", size: 0 },
      { bucket, key: "logs/stdout.log", kind: "file", size: 42 }
    ];
  }

  if (bucket === "logs-bucket") {
    return [
      { bucket, key: "logs/", kind: "folder", size: 0 },
      {
        bucket,
        key: "readme.txt",
        kind: "file",
        size: 10,
        lastModified: "2026-06-10T03:20:35Z",
        etag: "abc123"
      },
      {
        bucket,
        key: "archive.zip",
        kind: "file",
        size: 1024,
        lastModified: "2026-06-10T04:20:35Z",
        etag: "zip123"
      }
    ];
  }

  return [];
}
