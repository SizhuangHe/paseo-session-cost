import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerHistory } from "./server/history";
import { registerPrices } from "./server/prices";
import { TurnLog, registerTurnLog } from "./server/turn-log";

// The only hook is agent.turn.after. Without agent.open.before, a reload does not make open agents reopen.
export default function contribute(server: PluginServerContext) {
  registerPrices(server);
  const history = registerHistory(server);
  return registerTurnLog(server, new TurnLog(history.notify));
}
