import type { PluginServerContext } from "@getpaseo/plugin/server";
import { type Price, sessionCostPrice } from "../shared/price";

const URL = "https://models.dev/api.json";
const TTL_MS = 24 * 3600_000;
/** Model makers only: resellers set their own prices. */
const VENDORS = ["anthropic", "openai", "google", "deepseek", "zai", "mistral", "moonshotai", "xai"];

/** "some-provider/gemini-4-neon" and "claude-x[1m]" match on the bare model id. */
export function findPrice(catalog: unknown, model: string): Price | null {
  const id = model.slice(model.lastIndexOf("/") + 1).replace(/\[.*\]$/, "");
  const data = catalog as Record<string, { models?: Record<string, { cost?: Record<string, unknown> }> }> | null;
  for (const vendor of VENDORS) {
    const cost = data?.[vendor]?.models?.[id]?.cost;
    if (!cost || typeof cost.input !== "number" || typeof cost.output !== "number") continue;
    const cacheRead = typeof cost.cache_read === "number" ? cost.cache_read : cost.input;
    return { input: cost.input, output: cost.output, cacheRead };
  }
  return null;
}

export function registerPrices(server: PluginServerContext): void {
  let cached: { at: number; data: Promise<unknown> } | null = null;
  const catalog = () => {
    if (cached && Date.now() - cached.at < TTL_MS) return cached.data;
    const data = fetch(URL).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    cached = { at: Date.now(), data };
    // A failed download is retried on the next subscription.
    data.catch(() => {
      cached = null;
    });
    return data;
  };
  server.handle(sessionCostPrice, ({ model }, { push, signal }) => {
    void catalog()
      .then((data) => {
        if (!signal.aborted) return push({ price: findPrice(data, model) });
      })
      .catch((e) => console.error("[session-cost] price list failed", String(e)));
  });
}
