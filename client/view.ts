import { useState } from "react";
import { useSubscription } from "@getpaseo/plugin/client";
import { type Price, sessionCostPrice } from "../shared/price";
import { withEstimate } from "./estimate";
import { fmtTokens } from "./metrics";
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
  const reported = useSessionCost(agentId);
  const { points: history, totals } = useHistory(agentId);
  const price = usePrice(reported?.model ?? null);
  if (!reported) return null;
  // Whole-session totals from the record or the turn log win over Paseo's, which may leave out
  // subagents or count only since the process started.
  const session =
    totals
      ? {
          ...reported,
          tokens: { ...totals, inputText: fmtTokens(totals.input), outputText: fmtTokens(totals.output) },
        }
      : reported;
  const cacheReads = totals ? totals.cacheRead : history.reduce((sum, p) => sum + p.cacheRead, 0);
  return { ...withEstimate(session, cacheReads, price), cacheReads, history };
}
