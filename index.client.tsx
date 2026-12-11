import type { PluginClientContext } from "@getpaseo/plugin/client";
import { SessionCostPill } from "./client/pill";

export default function contribute(client: PluginClientContext) {
  return client.addComposerPillItem({ id: "session-cost", title: "Session cost", Component: SessionCostPill });
}
