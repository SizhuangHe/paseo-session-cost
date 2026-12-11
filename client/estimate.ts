import type { Price } from "../shared/price";
import { fmtCost } from "./format";
import type { SessionCost } from "./metrics";

export interface TokenUse {
  input: number;
  output: number;
  cachedInput: number;
}

export function priceTokens(t: TokenUse, p: Price): number {
  return (t.input * p.input + t.output * p.output + t.cachedInput * p.cacheRead) / 1_000_000;
}

/**
 * Fills in cost from the list price when the provider reports none (or $0, as subscription models
 * do). A provider's own non-zero cost is kept. `estimate` is the number behind an estimated cost.
 */
export function withEstimate(
  s: SessionCost,
  cacheReads: number,
  price: Price | null,
): { session: SessionCost; estimate: number | null } {
  if (!price || !s.tokens || (s.cost && s.cost !== "$0")) return { session: s, estimate: null };
  const estimate = priceTokens({ ...s.tokens, cachedInput: cacheReads }, price);
  return { session: { ...s, cost: fmtCost(estimate) }, estimate };
}
