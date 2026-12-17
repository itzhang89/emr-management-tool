import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi } from "vitest";
import { AnalysisActions, diagnosis, ruleDraft } from "./AnalysisActions";
import { RunbooksPanel } from "../runbooks/RunbooksPanel";
import type { ChatMessage, ChatSession } from "@/types/domain";
import { tauriClient } from "@/services/tauriClient";

vi.mock("@/services/tauriClient", () => ({
  tauriClient: {
    listChatMessages: vi.fn(),
    listRemediationRunbooks: vi.fn(async () => []),
    createRemediationRunbook: vi.fn(async () => ({ id: "saved" }))
  }
}));

const job = {
  jobId: "run",
  jobName: "a.b_20261216",
  accountId: "a",
  virtualClusterId: "v",
  region: "us-east-1",
  createdAt: "2026-12-16"
};
const session: ChatSession = {
  job,
  id: "s",
  assistantId: "emr-failure-analysis",
  title: "a.b",
  createdAt: "",
  updatedAt: "",
  messageCount: 2
};
const previous = { ...session, id: "old", job: { ...job, jobId: "prior", createdAt: "2026-12-15" } };
const answer: ChatMessage = {
  sessionId: "s",
  id: "m",
  createdAt: "",
  seq: 1,
  role: "assistant",
  content: "Inspect memory",
  toolCalls: [{ tool: "match_runbooks", callId: "call", args: { errorSummary: "OOMKilled" } }]
};
describe("EMR analysis follow-ups", () => {
  it("uses the latest diagnostic context and excludes subsequent chat", () => {
    expect(diagnosis([answer, { ...answer, role: "context_reset" }])).toBeUndefined();
    expect(
      diagnosis([
        { ...answer, content: "old" },
        { ...answer, role: "context_reset" },
        answer,
        { ...answer, content: "other" }
      ])
    ).toBe(answer);
  });
  it("reads only on demand and never appends the raw tool result or later conversation", async () => {
    const ask = vi.fn();
    vi.mocked(tauriClient.listChatMessages).mockResolvedValue([
      {
        ...answer,
        content: "Previous analysis" + "x".repeat(3200) + "cutoff",
        toolCalls: [{ ...answer.toolCalls[0], result: { logs: "raw logs" } }]
      },
      { ...answer, content: "follow-up" }
    ]);
    render(
      <AnalysisActions session={session} runs={[session, previous]} messages={[answer]} ask={ask} onRule={vi.fn()} />
    );
    expect(tauriClient.listChatMessages).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("Compare previous run"));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(tauriClient.listChatMessages).toHaveBeenCalledWith("old");
    expect(ask.mock.calls[0][0]).toContain("Previous analysis");
    expect(ask.mock.calls[0][0]).not.toMatch(/cutoff|raw logs|follow-up/);
  });
  it("previews an escaped, disabled rule and saves only on request without approval", async () => {
    const draft = ruleDraft("a.b", answer);
    expect("a.b_20261216").toMatch(new RegExp(draft.matchRules.jobNameRegex!));
    expect("axb_20261216").not.toMatch(new RegExp(draft.matchRules.jobNameRegex!));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RunbooksPanel accountId="a" initial={{ draft }} />
      </QueryClientProvider>
    );
    expect(await screen.findByDisplayValue("OOMKilled")).toBeInTheDocument();
    expect(tauriClient.createRemediationRunbook).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(tauriClient.createRemediationRunbook).toHaveBeenCalledWith(
        expect.objectContaining({
          matchRules: expect.objectContaining({ accountIds: ["a"] }),
          approved: false,
          enabled: false,
          actions: [{ type: "advise", message: "Inspect memory" }]
        })
      )
    );
  });
});
