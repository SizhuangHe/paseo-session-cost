import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** One turn: context size at its last request, the prompt tokens it read from cache and their share.
 * `compacted` marks the first turn measured after a compaction. */
export const TurnPointSchema = z.object({ context: z.number(), hit: z.number(), cacheRead: z.number(), compacted: z.boolean().optional() });
export type TurnPoint = z.infer<typeof TurnPointSchema>;

/** Session input and output from this plugin's own turn log, for agents that report no session totals. */
export const TotalsSchema = z.object({ input: z.number(), output: z.number() });
export type Totals = z.infer<typeof TotalsSchema>;

/** Pushed on subscribe and again when the turn log grows. `at` is the agent's last activity. */
export const sessionCostHistory = defineSubscription({
  name: "session-cost.history",
  input: z.object({ agentId: z.string(), at: z.string() }),
  event: z.object({ points: z.array(TurnPointSchema), totals: TotalsSchema.nullable() }),
});
