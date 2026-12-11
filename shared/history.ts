import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** One turn: context size at its last request, the prompt tokens it read from cache and their share.
 * `compacted` marks the first turn measured after a compaction. */
export const TurnPointSchema = z.object({ context: z.number(), hit: z.number(), cacheRead: z.number(), compacted: z.boolean().optional() });
export type TurnPoint = z.infer<typeof TurnPointSchema>;

/** Pushed once. `at` is the agent's last activity, so a finished turn subscribes again. */
export const sessionCostHistory = defineSubscription({
  name: "session-cost.history",
  input: z.object({ agentId: z.string(), at: z.string() }),
  event: z.object({ points: z.array(TurnPointSchema) }),
});
