import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** USD per million tokens. */
export const PriceSchema = z.object({ input: z.number(), output: z.number(), cacheRead: z.number() });
export type Price = z.infer<typeof PriceSchema>;

/** The model's public API list price, pushed once; null when unknown. */
export const sessionCostPrice = defineSubscription({
  name: "session-cost.price",
  input: z.object({ model: z.string() }),
  event: z.object({ price: PriceSchema.nullable() }),
});
