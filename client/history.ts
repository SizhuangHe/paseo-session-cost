import { useState } from "react";
import { useAgent, useSubscription } from "@getpaseo/plugin/client";
import { sessionCostHistory, type Totals, type TurnPoint } from "../shared/history";

export interface History {
  points: TurnPoint[];
  /** From the plugin's own turn log, for agents that report no session totals. */
  totals: Totals | null;
}

const NONE: History = { points: [], totals: null };

/** Per-turn points; empty while loading or without any record. */
export function useHistory(agentId: string): History {
  const live = useAgent(agentId, (a) => ({ status: a.status, lastActivityAt: a.lastActivityAt }));
  const at = live && live.status !== "running" ? String(live.lastActivityAt ?? "") : "";
  const [state, setState] = useState<{ agentId: string; history: History } | null>(null);
  const sub = useSubscription(sessionCostHistory, { agentId, at }, (e) =>
    setState({ agentId, history: { points: e.points, totals: e.totals } }),
  );
  if (sub.status === "error") return NONE;
  return state?.agentId === agentId ? state.history : NONE;
}
