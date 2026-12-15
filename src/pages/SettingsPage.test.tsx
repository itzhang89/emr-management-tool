import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SettingsPage } from "./SettingsPage";

const mocks = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  setActiveMutate: vi.fn(),
  startSsoLogin: vi.fn(),
  deleteMutate: vi.fn(),
  createMutateAsync: vi.fn(),
  updateMutateAsync: vi.fn(),
  importMutate: vi.fn(),
  loadMutateAsync: vi.fn(),
  accounts: [
    {
      id: "acct-1",
      name: "prod",
      region: "us-east-1",
      accessKeyIdMasked: "AKIA****",
      isActive: true
    },
    {
      id: "acct-2",
      name: "staging",
      region: "eu-west-1",
      accessKeyIdMasked: "AKIB****",
      isActive: false
    }
  ],
  cliProfiles: [
    {
      profileName: "ready-profile",
      region: "ap-southeast-1",
      accessKeyIdMasked: "AKIA****READY",
      canImport: true
    },
    {
      profileName: "prod",
      region: "eu-central-1",
      accessKeyIdMasked: "AKIA****DUP",
      canImport: true
    },
    {
      profileName: "no-region",
      region: undefined,
      accessKeyIdMasked: "AKIA****NONE",
      canImport: true
    },
    {
      profileName: "already-imported",
      region: "us-east-1",
      accessKeyIdMasked: "AKIA****",
      canImport: true
    }
  ]
}));

const release = vi.hoisted(() => ({ canUseAutoUpdater: false }));

vi.mock("@/services/releaseInfo", () => ({
  getReleaseInfo: () => ({
    appChannel: "stable",
    platform: "unknown",
    version: "0.1.0",
    distribution: "installer",
    isPortable: false,
    channelLabel: "Stable",
    isDevelopment: false,
    canUseAutoUpdater: release.canUseAutoUpdater
  })
}));

vi.mock("sonner", () => ({
  toast: {
    info: mocks.toastInfo,
    message: mocks.toastInfo,
    success: mocks.toastSuccess,
    error: mocks.toastError
  }
}));

vi.mock("@/hooks/useAwsSettings", () => ({
  useAwsAccounts: () => ({ data: mocks.accounts, isLoading: false, error: null }),
  useAwsCliProfiles: () => ({ data: mocks.cliProfiles, isLoading: false, error: null }),
  useCreateAwsAccount: () => ({ mutateAsync: mocks.createMutateAsync, isPending: false }),
  useUpdateAwsAccount: () => ({ mutateAsync: mocks.updateMutateAsync, isPending: false }),
  useDeleteAwsAccount: () => ({ mutate: mocks.deleteMutate, isPending: false }),
  useImportAwsCliProfile: () => ({ mutate: mocks.importMutate, isPending: false }),
  useLoadAwsCliProfile: () => ({ mutateAsync: mocks.loadMutateAsync, isPending: false }),
  useSetActiveAwsAccount: () => ({ mutate: mocks.setActiveMutate, isPending: false }),
  useTestAwsCredentials: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTestAwsAccount: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useActiveAwsAccount: () => ({ data: mocks.accounts[0], isLoading: false, error: null }),
  useStartAwsSsoLogin: () => ({ mutate: mocks.startSsoLogin, isPending: false }),
  useCancelAwsSsoLogin: () => ({ mutate: vi.fn(), isPending: false }),
  useSignOutAwsSso: () => ({ mutate: vi.fn(), isPending: false }),
  useSubmitAwsMfaCode: () => ({ mutateAsync: vi.fn(), isPending: false })
}));

describe("SettingsPage updates", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    mocks.accounts[0] = {
      id: "acct-1",
      name: "prod",
      region: "us-east-1",
      accessKeyIdMasked: "AKIA****",
      isActive: true
    };
    mocks.accounts[1] = {
      id: "acct-2",
      name: "staging",
      region: "eu-west-1",
      accessKeyIdMasked: "AKIB****",
      isActive: false
    };
    mocks.loadMutateAsync.mockResolvedValue({
      profileName: "no-region",
      accessKeyId: "AKIANONE",
      secretAccessKey: "secret-none",
      region: undefined
    });
  });

  it("shows the running version without a check-for-updates control", () => {
    renderSettingsPage();

    expect(screen.getByText("v0.1.0")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Check for Updates/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Automatic updates" })).not.toBeInTheDocument();
  });

  it("opens the add-account dialog from the + button with an empty region by default", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    expect(screen.queryByRole("heading", { name: "AWS Credentials" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Add account/i }));
    expect(screen.getByRole("heading", { name: "Add AWS Account" })).toBeInTheDocument();

    const regionInput = screen.getByPlaceholderText("eu-central-1");
    expect(regionInput).toHaveValue("");
    await user.type(regionInput, "ap-south-1");
    expect(regionInput).toHaveValue("ap-south-1");
  });

  it("lets the user reveal the secret access key while adding an account", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    await user.click(screen.getByRole("button", { name: /Add account/i }));

    const dialog = screen.getByRole("dialog");
    const secretInput = within(dialog).getByPlaceholderText("Secret key paired with the access key");
    await user.type(secretInput, "super-secret");
    expect(secretInput).toHaveAttribute("type", "password");

    await user.click(within(dialog).getByRole("button", { name: /Show secret access key/i }));
    expect(secretInput).toHaveAttribute("type", "text");
    expect(secretInput).toHaveValue("super-secret");

    await user.click(within(dialog).getByRole("button", { name: /Hide secret access key/i }));
    expect(secretInput).toHaveAttribute("type", "password");
  });

  it("filters locally without activating an account from the search field", async () => {
    const user = userEvent.setup();
    renderSettingsPage();
    await user.keyboard("{Control>}f{/Control}");
    const search = screen.getByRole("textbox", { name: "Search accounts" });
    expect(search).toHaveFocus();
    await user.keyboard("EU-WEST{ArrowDown}{Enter}");
    expect(screen.queryByText("prod")).not.toBeInTheDocument();
    expect(screen.getByText("staging")).toBeInTheDocument();
    expect(mocks.setActiveMutate).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    await user.keyboard("missing");
    await user.click(within(screen.getByRole("table")).getByRole("button", { name: "Clear search" }));
    expect(screen.getByText("prod")).toBeInTheDocument();
  });

  it("edits only the selected account with plain E and leaves modified shortcuts alone", async () => {
    const user = userEvent.setup();
    renderSettingsPage();
    await user.keyboard("e");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByText("staging"));
    await user.keyboard("{Meta>}e{/Meta}{Control>}e{/Control}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.keyboard("e");
    const dialog = within(screen.getByRole("dialog", { name: "Edit AWS Account" }));
    expect(dialog.getByLabelText("Account Name (locked)")).toHaveValue("staging");
    expect(mocks.setActiveMutate).not.toHaveBeenCalled();
  });

  it("keeps E local to search and open dialogs", async () => {
    const user = userEvent.setup();
    renderSettingsPage();
    await user.keyboard("{ArrowDown}{Control>}f{/Control}e");
    expect(screen.getByRole("textbox", { name: "Search accounts" })).toHaveValue("e");
    await user.keyboard("{Escape}{Escape}{ArrowDown}");
    await user.click(screen.getByRole("button", { name: "More actions for prod" }));
    await user.keyboard("e");
    expect(screen.queryByRole("heading", { name: "Edit AWS Account" })).not.toBeInTheDocument();
  });

  it("moves selection independently of the active account and activates with Enter", async () => {
    const user = userEvent.setup();
    renderSettingsPage();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByText("prod").closest("tr")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByText("staging").closest("tr")).toHaveAttribute("aria-selected", "true");
    expect(mocks.setActiveMutate).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(mocks.setActiveMutate).toHaveBeenCalledWith("acct-2", expect.any(Object));
  });

  it("keeps identity details off the table and suppresses shortcuts inside dialogs", async () => {
    const user = userEvent.setup();
    renderSettingsPage();
    expect(screen.queryByText("AKIA****")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", {name: "More actions for prod"}));
    await user.click(screen.getByRole("button", {name: "Account details"}));
    expect(within(screen.getByRole("dialog")).getByText("AKIA****")).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(mocks.setActiveMutate).not.toHaveBeenCalled();
  });

  it("switches authentication fields without losing the account name", async () => {
    const user = userEvent.setup();
    renderSettingsPage();
    await user.click(screen.getByRole("button", {name:"Add account"}));
    const dialog = within(screen.getByRole("dialog"));
    const name = dialog.getByPlaceholderText(/prod-analytics/);
    await user.type(name, "data-platform");
    await user.click(dialog.getByText("SSO"));
    expect(dialog.getByText("SSO start URL")).toBeInTheDocument();
    expect(dialog.queryByText("Secret Access Key")).not.toBeInTheDocument();
    await user.click(dialog.getByText("Assume Role"));
    expect(dialog.getByText("Role ARN")).toBeInTheDocument();
    expect(name).toHaveValue("data-platform");
  });

  it("uses the standard activation flow for Assume Role without MFA", async () => {
    Object.assign(mocks.accounts[1], { authMethod: "assumeRole" });
    const user = userEvent.setup();
    renderSettingsPage();
    await user.click(screen.getByRole("button", { name: "Use staging" }));
    expect(mocks.setActiveMutate).toHaveBeenCalledWith("acct-2", expect.any(Object));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a separate sign-in action for a signed-out SSO account", async () => {
    Object.assign(mocks.accounts[1], { authMethod: "sso" });
    const user = userEvent.setup();
    renderSettingsPage();
    await user.click(screen.getByRole("button", { name: "Sign in staging" }));
    expect(mocks.startSsoLogin).toHaveBeenCalledWith("acct-2", expect.any(Object));
    expect(mocks.setActiveMutate).not.toHaveBeenCalled();
  });

  it("switches the active account on double-click", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    await user.dblClick(screen.getByText("staging"));

    expect(mocks.setActiveMutate).toHaveBeenCalledWith("acct-2", expect.any(Object));
  });

  it("lets the user cancel SSO reauthentication or complete it to activate the account", async () => {
    const user = userEvent.setup();
    const requireSso = (_id: string, { onError }: { onError: (error: unknown) => void }) => {
      onError({ code: "SsoLoginRequired" });
    };
    mocks.setActiveMutate.mockImplementationOnce(requireSso).mockImplementationOnce(requireSso);
    mocks.startSsoLogin.mockImplementationOnce((_id, { onSuccess }) => onSuccess());
    renderSettingsPage();

    const activate = screen.getByRole("button", { name: "Use staging" });
    await user.click(activate);
    const dialog = screen.getByRole("dialog", { name: "Sign in with SSO" });
    expect(dialog).toHaveTextContent("staging");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mocks.startSsoLogin).not.toHaveBeenCalled();
    expect(mocks.setActiveMutate).toHaveBeenCalledTimes(1);

    await user.click(activate);
    await user.click(within(screen.getByRole("dialog", { name: "Sign in with SSO" }))
      .getByRole("button", { name: "Sign in with SSO" }));
    expect(mocks.startSsoLogin).toHaveBeenCalledWith("acct-2", expect.any(Object));
    expect(mocks.setActiveMutate).toHaveBeenCalledTimes(3);
    expect(mocks.setActiveMutate).toHaveBeenLastCalledWith("acct-2", expect.any(Object));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens edit dialog with locked account name and masked credentials", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    await user.click(screen.getAllByRole("button", { name: /Edit/i })[0]);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Edit AWS Account" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Account Name \(locked\)/i)).toBeDisabled();
    expect(within(dialog).getByLabelText(/Access Key ID \(masked\)/i)).toHaveValue("AKIA****");
    expect(within(dialog).getByLabelText(/Secret Access Key \(masked\)/i)).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /^Change$/i })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", {name:"Access Key"})).toBeEnabled();
  });

  it("asks for confirmation before deleting an account", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    await user.click(screen.getByRole("button", { name: "More actions for prod" }));
    await user.click(screen.getByRole("button", { name: "Delete account" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: /Delete AWS account/i })).toBeInTheDocument();
    expect(mocks.deleteMutate).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: /^Delete$/i }));
    expect(mocks.deleteMutate).toHaveBeenCalledWith("acct-1", expect.any(Object));
  });

  it("imports a complete CLI profile directly", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    const dialog = await openImportDialog(user);
    const importButtons = within(dialog).getAllByRole("button", { name: /Import/i });
    await user.click(importButtons[0]);

    expect(mocks.importMutate).toHaveBeenCalledWith(
      {
        profileName: "ready-profile",
        name: "ready-profile",
        region: "ap-southeast-1",
        makeActive: true
      },
      expect.any(Object)
    );
    expect(mocks.loadMutateAsync).not.toHaveBeenCalled();
  });

  it("keeps CLI profiles out of the top-level page until the import icon is clicked", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    expect(screen.queryByText("ready-profile")).not.toBeInTheDocument();

    const dialog = await openImportDialog(user);
    expect(within(dialog).getByText("ready-profile")).toBeInTheDocument();
  });

  it("marks a profile whose name matches an account and blocks re-importing it", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    const dialog = await openImportDialog(user);
    // CLI profile "prod" shares the account display name "prod".
    const row = within(dialog).getByText("prod", { selector: "p" }).closest("div.rounded-md") as HTMLElement;

    expect(within(row).getByText("Imported")).toBeInTheDocument();
    expect(within(row).getByText(/Already imported as “prod”/)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /Import/i })).toBeDisabled();

    await user.click(within(row).getByRole("button", { name: /Import/i }));
    expect(mocks.importMutate).not.toHaveBeenCalled();
    expect(mocks.loadMutateAsync).not.toHaveBeenCalled();
  });

  it("allows importing a profile that reuses an access key under a different name", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    const dialog = await openImportDialog(user);
    const row = within(dialog).getByText("already-imported").closest("div.rounded-md") as HTMLElement;

    expect(within(row).queryByText("Imported")).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /Import/i })).toBeEnabled();
  });

  it("blocks importing a CLI profile whose name already matches an account", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    const dialog = await openImportDialog(user);
    const rows = within(dialog).getAllByText("prod");
    const profileRow = rows
      .map((node) => node.closest("div.rounded-md"))
      .find((node): node is HTMLElement =>
        Boolean(node instanceof HTMLElement && within(node).queryByRole("button", { name: /Import/i }))
      );

    expect(profileRow).toBeTruthy();
    expect(within(profileRow!).getByText("Imported")).toBeInTheDocument();
    expect(within(profileRow!).getByRole("button", { name: /Import/i })).toBeDisabled();
    await user.click(within(profileRow!).getByRole("button", { name: /Import/i }));
    expect(mocks.importMutate).not.toHaveBeenCalled();
    expect(mocks.loadMutateAsync).not.toHaveBeenCalled();
  });

  it("opens the add form when importing a CLI profile without a region", async () => {
    const user = userEvent.setup();

    renderSettingsPage();
    const profilesDialog = await openImportDialog(user);
    const importButtons = within(profilesDialog).getAllByRole("button", { name: /Import/i });
    await user.click(importButtons[2]);

    expect(mocks.loadMutateAsync).toHaveBeenCalledWith("no-region");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Import AWS CLI Profile" })).toBeInTheDocument();
    expect(within(dialog).getByText(/This profile has no region/i)).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("AKIANONE")).toBeInTheDocument();
    expect(within(dialog).getByPlaceholderText("eu-central-1")).toHaveValue("");
  });

  describe("beta updates toggle", () => {
    beforeEach(() => {
      release.canUseAutoUpdater = true;
    });

    it("defaults beta updates to off and persists toggling it on", async () => {
      const user = userEvent.setup();
      renderSettingsPage();

      const toggle = screen.getByRole("switch", { name: "Beta updates" });
      expect(toggle).not.toBeChecked();

      await user.click(toggle);

      expect(toggle).toBeChecked();
      expect(window.localStorage.getItem("emr-eks:beta-updates")).toBe("true");
    });

    it("reflects a previously enabled preference on mount", () => {
      window.localStorage.setItem("emr-eks:beta-updates", "true");
      renderSettingsPage();

      expect(screen.getByRole("switch", { name: "Beta updates" })).toBeChecked();
    });

    it("disables the toggle when the current build cannot auto-update", () => {
      release.canUseAutoUpdater = false;
      renderSettingsPage();

      expect(screen.getByRole("switch", { name: "Beta updates" })).toBeDisabled();
    });
  });
});

async function openImportDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Import AWS CLI profiles/i }));
  return screen.findByRole("dialog");
}

function renderSettingsPage() {
  return render(
    <TooltipProvider>
      <SettingsPage />
    </TooltipProvider>
  );
}
