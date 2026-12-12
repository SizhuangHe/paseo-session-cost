import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** One turn: context size at its last request (null when unknown, as for backfilled ACP turns), the prompt tokens it read from cache and their share.
 * `compacted` marks the first turn measured after a compaction. */
export const TurnPointSchema = z.object({ context: z.number().nullable(), hit: z.number(), cacheRead: z.number(), compacted: z.boolean().optional() });
export type TurnPoint = z.infer<typeof TurnPointSchema>;

/**
 * Whole-session tokens, subagents and workflow agents included. `input` is prompt tokens not read from
 * cache (cache writes included). Null when the plugin has no source for them; Paseo's totals are used then.
 */
export const TotalsSchema = z.object({ input: z.number(), output: z.number(), cacheRead: z.number() });
export type Totals = z.infer<typeof TotalsSchema>;

/** Pushed on subscribe and again when the turn log grows. `at` is the agent's last activity. */
export const sessionCostHistory = defineSubscription({
  name: "session-cost.history",
  input: z.object({ agentId: z.string(), at: z.string() }),
  event: z.object({ points: z.array(TurnPointSchema), totals: TotalsSchema.nullable() }),
});
