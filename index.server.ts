import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerHistory } from "./server/history";
import { registerPrices } from "./server/prices";

// No hooks: a plugin without agent.open.before does not make open agents reopen on reload.
export default function contribute(server: PluginServerContext) {
  registerPrices(server);
  registerHistory(server);
  // Nothing to clean up: no watchers or timers.
  return () => {};
}
