import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { TurnCharts } from "./charts";
import { fmtCost } from "./format";
import { cacheRowLabel, fmtTokens, pillView, totalTokens } from "./metrics";
import { useSessionView } from "./view";

const NUM = { fontVariant: ["tabular-nums" as const] };
const wholeK = (v: number) => (v < 1000 ? String(v) : `${Math.round(v / 1000)}K`);

export function SessionCostCard({ agentId, theme, compact }: { agentId: string; theme: PluginTheme; compact?: boolean }) {
  const c = theme.colors;
  const data = useSessionView(agentId);
  const [sinceCompact, setSinceCompact] = useState(false);
  if (!data || !pillView(data.session)) return null;
  const { session: s, estimate, history, cacheReads: cached } = data;
  const t = s.tokens;
  const big = { fontSize: 30, fontWeight: "300" as const, color: c.foreground, ...NUM };
  const muted = { fontSize: 12, color: c.foregroundMuted };
  const value = { color: c.foreground, ...NUM };
  const rule = <View style={{ height: 1, backgroundColor: c.border, marginTop: 12, marginBottom: 10 }} />;

  // No average next to a provider's own cost: it may cover less of the session than the turns do.
  const turns: string[] = [];
  if (history.length > 0) turns.push(`${history.length} turns`);
  if (history.length > 0 && estimate !== null) turns.push(`${fmtCost(estimate / history.length)} each`);

  // -1 when the session was never compacted: no switch then.
  const compactAt = history.reduce((found, p, i) => (p.compacted ? i : found), -1);
  const points = sinceCompact && compactAt >= 0 ? history.slice(compactAt) : history;

  return (
    // A bottom sheet on compact layouts spans the screen: fill it. A desktop popover sizes to the card.
    <View style={{ width: compact ? "100%" : 320, maxWidth: "100%", padding: 16 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", columnGap: 18 }}>
        {s.cost ? <Text style={big}>{s.cost}</Text> : null}
        {t ? (
          <Text style={big}>
            {fmtTokens(totalTokens(t, cached))}
            <Text style={muted}> tokens</Text>
          </Text>
        ) : null}
      </View>
      {turns.length > 0 ? <Text style={{ ...muted, marginTop: 3, ...NUM }}>{turns.join(" · ")}</Text> : null}
      {t ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 8 }}>
          {cached > 0 ? (
            <Text style={muted}>
              cache <Text style={value}>{fmtTokens(cached)}</Text>
            </Text>
          ) : null}
          <Text style={muted}>
            in <Text style={value}>{t.inputText}</Text>
          </Text>
          <Text style={muted}>
            out <Text style={value}>{t.outputText}</Text>
          </Text>
        </View>
      ) : s.tokensRaw ? (
        <Text style={{ ...muted, marginTop: 8 }}>
          Tokens <Text style={value}>{s.tokensRaw}</Text>
        </Text>
      ) : null}
      {history.length > 1 ? (
        <>
          {rule}
          {compactAt >= 0 ? (
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 4, marginBottom: 6 }}>
              {[false, true].map((since) => (
                <Pressable
                  key={String(since)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sinceCompact === since }}
                  onPress={() => setSinceCompact(since)}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: sinceCompact === since ? c.border : "transparent",
                  }}
                >
                  <Text style={{ fontSize: 11, color: sinceCompact === since ? c.foreground : c.foregroundMuted }}>
                    {since ? "Since compact" : "All"}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <TurnCharts points={points} format={wholeK} divider={rule} theme={theme} />
        </>
      ) : s.cache ? (
        <>
          {rule}
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={muted}>{cacheRowLabel(s.cache.label)}</Text>
            <Text style={{ fontSize: 12, ...value }}>{s.cache.value}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}
