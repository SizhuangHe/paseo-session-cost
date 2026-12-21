import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { SessionCostCard } from "./card";
import { pillView } from "./metrics";
import { useSessionView } from "./view";

export function SessionCostPill({ agentId, openPopover }: PluginComposerPillItemProps) {
  const data = useSessionView(agentId);
  const view = data ? pillView(data.session, data.cacheReads) : null;
  // Close over agentId; older apps do not pass it to the popover.
  const Content = useMemo(
    () =>
      function SessionCostContent({ theme, layout }: { theme: PluginTheme; layout?: { compact: boolean } }) {
        return <SessionCostCard agentId={agentId} theme={theme} compact={layout?.compact === true} />;
      },
    [agentId],
  );
  if (!view) return null;
  return (
    <ComposerPill icon={view.icon} label={view.label} title={view.title} onPress={() => openPopover(Content)} />
  );
}
