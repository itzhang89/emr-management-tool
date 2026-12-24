import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AwsAccountCredentialsInput,
  AwsAccountSummary,
  AwsAccountUpdateInput,
  AwsCredentialsInput,
  ImportAwsCliProfileRequest
} from "@/types/domain";
import { awsCredentialsService } from "@/services/awsCredentialsService";
import { getSessionRemaining } from "@/services/authSessionDisplay";
import { useSessionStore } from "@/stores/sessionStore";

export function useAwsSettings() {
  return useQuery({
    queryKey: ["aws-settings"],
    queryFn: awsCredentialsService.getSettings
  });
}

export function useAwsAccounts() {
  return useQuery({
    queryKey: ["aws-accounts"],
    queryFn: awsCredentialsService.listAccounts
  });
}

export function useActiveAwsAccount() {
  const accounts = useAwsAccounts();
  return {
    ...accounts,
    data: accounts.data?.find((account) => account.isActive)
  };
}

export function useAwsCliProfiles() {
  return useQuery({
    queryKey: ["aws-cli-profiles"],
    queryFn: awsCredentialsService.listCliProfiles
  });
}

function invalidateAccountScopedQueries(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
  void queryClient.invalidateQueries({ queryKey: ["virtual-clusters"] });
  void queryClient.invalidateQueries({ queryKey: ["job-runs"] });
  void queryClient.invalidateQueries({ queryKey: ["job-run"] });
  void queryClient.invalidateQueries({ queryKey: ["s3-buckets"] });
  void queryClient.invalidateQueries({ queryKey: ["s3-objects"] });
  void queryClient.invalidateQueries({ queryKey: ["s3-text-object"] });
  // Logs are fetched through four more keys, all of them now account-scoped;
  // leaving them out let the previous account's log text survive the switch.
  void queryClient.invalidateQueries({ queryKey: ["job-log-streams"] });
  void queryClient.invalidateQueries({ queryKey: ["job-logs"] });
  void queryClient.invalidateQueries({ queryKey: ["s3-job-log-objects"] });
  void queryClient.invalidateQueries({ queryKey: ["s3-job-log-object"] });
  void queryClient.invalidateQueries({ queryKey: ["jobConfigTemplates"] });
}

export function useCreateAwsAccount() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (account: AwsAccountCredentialsInput) => awsCredentialsService.createAccount(account),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["virtual-clusters"] });
    }
  });
}

export function useImportAwsCliProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (request: ImportAwsCliProfileRequest) => awsCredentialsService.importCliProfile(request),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["virtual-clusters"] });
    }
  });
}

export function useLoadAwsCliProfile() {
  return useMutation({
    mutationFn: (profileName: string) => awsCredentialsService.loadCliProfile(profileName)
  });
}

export function useSetActiveAwsAccount() {
  const queryClient = useQueryClient();
  const resetAccountScopedSession = useSessionStore((state) => state.resetAccountScopedSession);

  return useMutation({
    // Settings and the sidebar can both activate profiles. Preserve selection order
    // even when an earlier activation is waiting for a session refresh.
    scope: { id: "activate-aws-account" },
    mutationFn: async (accountId: string) => {
      const account = queryClient
        .getQueryData<AwsAccountSummary[]>(["aws-accounts"])
        ?.find((item) => item.id === accountId);
      if (account?.authMethod && account.authMethod !== "accessKey") {
        const auth = await awsCredentialsService.getAuthStatus(accountId);
        const remaining = getSessionRemaining(auth.sessionExpiresAt);
        // The backend starts treating credentials as stale before they expire.
        // Only start an interactive login once they have actually expired.
        const missingRoleSession = auth.authMethod === "assumeRole" && auth.status === "signedIn" && !auth.sessionExpiresAt;
        if (missingRoleSession || (auth.status !== "signedIn" && (!remaining || remaining.tone === "expired"))) {
          if (auth.status === "needsMfa" || auth.status === "needsLogin") {
            throw {
              kind: "auth",
              code: auth.status === "needsMfa" ? "MfaCodeRequired" : "SsoLoginRequired",
              message: auth.message
            };
          }
          try {
            await awsCredentialsService.refreshSession(accountId);
          } catch (error) {
            if (
              auth.authMethod === "sso" && error && typeof error === "object" &&
              "service" in error && error.service === "sso" &&
              "code" in error && error.code === "UnauthorizedException"
            ) {
              throw { kind: "auth", code: "SsoLoginRequired" };
            }
            throw error;
          }
        }
      }
      return awsCredentialsService.setActiveAccount(accountId);
    },
    onSuccess: (activeAccount) => {
      const previous = queryClient
        .getQueryData<AwsAccountSummary[]>(["aws-accounts"])
        ?.find((account) => account.id === activeAccount.id);
      queryClient.setQueryData<AwsAccountSummary[]>(["aws-accounts"], (accounts) => {
        if (!accounts) return [activeAccount];
        return accounts.map((account) =>
          account.id === activeAccount.id ? activeAccount : { ...account, isActive: false }
        );
      });
      if (!previous?.isActive) resetAccountScopedSession();
      invalidateAccountScopedQueries(queryClient);
    }
  });
}

export function useRenameAwsAccount() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ accountId, name }: { accountId: string; name: string }) =>
      awsCredentialsService.renameAccount(accountId, name),
    onSuccess: (renamed) => {
      queryClient.setQueryData<AwsAccountSummary[]>(["aws-accounts"], (accounts) => {
        if (!accounts) return [renamed];
        return accounts.map((account) => (account.id === renamed.id ? { ...account, ...renamed } : account));
      });
      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
    }
  });
}

export function useUpdateAwsAccount() {
  const queryClient = useQueryClient();
  const resetAccountScopedSession = useSessionStore((state) => state.resetAccountScopedSession);

  return useMutation({
    mutationFn: (account: AwsAccountUpdateInput) => awsCredentialsService.updateAccount(account),
    onSuccess: (updated, variables) => {
      const previous = queryClient
        .getQueryData<AwsAccountSummary[]>(["aws-accounts"])
        ?.find((account) => account.id === variables.accountId);
      const regionChanged = previous !== undefined && previous.region !== updated.region;

      queryClient.setQueryData<AwsAccountSummary[]>(["aws-accounts"], (accounts) => {
        if (!accounts) return [updated];
        return accounts.map((account) => (account.id === updated.id ? { ...account, ...updated } : account));
      });
      void queryClient.invalidateQueries({ queryKey: ["s3-iam-username", updated.id] });

      if (regionChanged && updated.isActive) {
        resetAccountScopedSession();
        invalidateAccountScopedQueries(queryClient);
        return;
      }

      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
      if (regionChanged || updated.isActive) {
        void queryClient.invalidateQueries({ queryKey: ["virtual-clusters"] });
      }
    }
  });
}

export function useDeleteAwsAccount() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (accountId: string) => awsCredentialsService.deleteAccount(accountId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["virtual-clusters"] });
    }
  });
}

export function useSaveAwsCredentials() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (credentials: AwsCredentialsInput) => awsCredentialsService.save(credentials),
    onSuccess: (settings) => queryClient.setQueryData(["aws-settings"], settings)
  });
}

export function useTestAwsCredentials() {
  return useMutation({
    mutationFn: (credentials: AwsCredentialsInput) => awsCredentialsService.testConnection(credentials)
  });
}

export function useTestAwsAccount() {
  return useMutation({
    mutationFn: awsCredentialsService.testAccountConnection
  });
}

export function useAwsAccountAuthStatus(accountId: string | undefined) {
  return useQuery({
    queryKey: ["aws-account-auth-status", accountId],
    queryFn: () => awsCredentialsService.getAuthStatus(accountId!),
    enabled: Boolean(accountId)
  });
}

export function useStartAwsSsoLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) => awsCredentialsService.startSsoLogin(accountId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["aws-account-auth-status"] });
    }
  });
}

export function useCancelAwsSsoLogin() {
  return useMutation({
    mutationFn: (accountId: string) => awsCredentialsService.cancelSsoLogin(accountId)
  });
}

export function useSignOutAwsSso() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) => awsCredentialsService.signOutSso(accountId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["aws-account-auth-status"] });
    }
  });
}

export function useSubmitAwsMfaCode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, tokenCode }: { accountId: string; tokenCode: string }) =>
      awsCredentialsService.submitMfaCode(accountId, tokenCode),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["aws-accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["aws-account-auth-status"] });
    }
  });
}
