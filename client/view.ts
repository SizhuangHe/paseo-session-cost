import { useState } from "react";
import { useSubscription } from "@getpaseo/plugin/client";
import { type Price, sessionCostPrice } from "../shared/price";
import { withEstimate } from "./estimate";
import { useSessionCost } from "./query";
import { useHistory } from "./history";

function usePrice(model: string | null): Price | null {
  const [state, setState] = useState<{ model: string; price: Price | null } | null>(null);
  const sub = useSubscription(sessionCostPrice, { model: model ?? "" }, (e) =>
    setState({ model: model ?? "", price: e.price }),
  );
  if (sub.status === "error") return null;
  return state && state.model === model ? state.price : null;
}

/** Session totals and per-turn history, with cost estimated from the list price where needed. */
export function useSessionView(agentId: string) {
  const session = useSessionCost(agentId);
  const history = useHistory(agentId);
  const price = usePrice(session?.model ?? null);
  if (!session) return null;
  const cacheReads = history.reduce((sum, p) => sum + p.cacheRead, 0);
  return { ...withEstimate(session, cacheReads, price), cacheReads, history };
}
