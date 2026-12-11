import { useState } from "react";
import { useAgent, useSubscription } from "@getpaseo/plugin/client";
import { sessionCostHistory, type TurnPoint } from "../shared/history";

const NONE: TurnPoint[] = [];

/** Per-turn points; empty while loading or without a session record. */
export function useHistory(agentId: string): TurnPoint[] {
  const live = useAgent(agentId, (a) => ({ status: a.status, lastActivityAt: a.lastActivityAt }));
  const at = live && live.status !== "running" ? String(live.lastActivityAt ?? "") : "";
  const [state, setState] = useState<{ agentId: string; points: TurnPoint[] } | null>(null);
  const sub = useSubscription(sessionCostHistory, { agentId, at }, (e) => setState({ agentId, points: e.points }));
  if (sub.status === "error") return NONE;
  return state?.agentId === agentId ? state.points : NONE;
}
