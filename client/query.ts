import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { useAgent, usePaseo } from "@getpaseo/plugin/client";
import { readSessionCost, type SessionCost } from "./metrics";

/** Session totals for one agent. Refetches when a turn ends; no polling. */
export function useSessionCost(agentId: string): SessionCost | null {
  const paseo = usePaseo();
  const live = useAgent(agentId, (a) => ({ status: a.status, lastActivityAt: a.lastActivityAt }));
  const status = live?.status ?? null;
  const settledAt = status === "running" ? null : (live?.lastActivityAt ?? null);
  const query = useQuery({
    queryKey: ["session-cost", agentId, status, settledAt],
    queryFn: async () => {
      const result = await paseo.agents.ref(agentId).refresh();
      if (!result) throw new Error("Agent not found");
      const { sessionMetrics, runtimeInfo, model } = result.agent;
      return readSessionCost(sessionMetrics, runtimeInfo?.model ?? model ?? null);
    },
    // Only reuse the previous value for the same agent.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === agentId ? prev : undefined),
    retry: 1,
  });
  // Keep the last good value for this agent when a refresh fails.
  const last = useRef<{ agentId: string; value: SessionCost } | null>(null);
  if (query.data) last.current = { agentId, value: query.data };
  return query.data ?? (last.current?.agentId === agentId ? last.current.value : null);
}
