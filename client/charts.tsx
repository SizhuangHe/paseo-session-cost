import type { PluginTheme } from "@getpaseo/plugin";
import { useState } from "react";
import { type LayoutChangeEvent, Text, View } from "react-native";
import type { TurnPoint } from "../shared/history";
import { group } from "./turn-groups";

const AREA_H = 34;
const STRIP_H = 20;
const STEP = 2;
/** The theme has no neutral blue; these two read on light and dark. */
const HIT_NORMAL = "#5b7fa6";
const HIT_LOW = "#d9822b";
const NUM = { fontVariant: ["tabular-nums" as const] };

function Head({ label, value, theme }: { label: string; value: string; theme: PluginTheme }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
      <Text style={{ fontSize: 12, color: c.foregroundMuted }}>{label}</Text>
      <Text style={{ fontSize: 16, fontWeight: "500", color: c.foreground, ...NUM }}>{value}</Text>
    </View>
  );
}

function Foot({ left, right, theme }: { left: React.ReactNode; right: string; theme: PluginTheme }) {
  const style = { fontSize: 10, color: theme.colors.foregroundMuted, ...NUM };
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 3 }}>
      <Text style={style}>{left}</Text>
      <Text style={style}>{right}</Text>
    </View>
  );
}

/** Context and cache hit over all turns, on one shared x axis: a position is the same turn in both. */
export function TurnCharts(props: {
  points: TurnPoint[];
  format: (v: number) => string;
  /** Between the two charts. */
  divider: React.ReactNode;
  theme: PluginTheme;
}) {
  const { points, format, theme } = props;
  const c = theme.colors;
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const groups = group(points, width > 0 ? Math.max(1, Math.floor(width / 2)) : 120);
  const wide = width / groups.length;
  const at = hover !== null ? groups[Math.min(hover, groups.length - 1)]! : points[points.length - 1]!;
  const box = {
    onLayout: (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width),
    onPointerMove: (e: { nativeEvent: { offsetX: number } }) => {
      if (width > 0) setHover(Math.max(0, Math.min(groups.length - 1, Math.floor(e.nativeEvent.offsetX / wide))));
    },
    onPointerLeave: () => setHover(null),
  };
  const marker =
    hover !== null ? (
      <View
        style={{ position: "absolute", left: (hover + 0.5) * wide, top: 0, bottom: 0, width: 1, backgroundColor: c.border }}
      />
    ) : null;

  const sizes = groups.flatMap((g) => (g.context === null ? [] : [g.context]));
  const peak = sizes.length ? Math.max(...sizes) : 0;
  const low = sizes.length ? Math.min(...sizes) : 0;
  // Each point sits over the middle of its turn's bar. Turns with no known context leave a gap.
  const pts = groups.map((g, i) => ({
    x: (i + 0.5) * wide,
    y: g.context === null ? null : AREA_H - 3 - (peak > low ? (g.context - low) / (peak - low) : 0.5) * (AREA_H - 6),
  }));
  const segments: { a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (a.y !== null && b.y !== null) segments.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } });
  }
  // The fill is thin columns under the line; React Native has no polygons.
  const columns: { x: number; y: number }[] = [];
  for (const { a, b } of segments) {
    for (let x = a.x; x < b.x; x += STEP) columns.push({ x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x || 1) });
  }
  const turns = `${points.length} turns`;

  return (
    <View>
      <Head label="Context" value={at.context === null ? "–" : format(at.context)} theme={theme} />
      <View style={{ height: AREA_H, marginTop: 6 }} {...box}>
        {/* No pointer events, so offsetX stays relative to the box above. */}
        <View style={{ height: AREA_H, pointerEvents: "none" }}>
          {marker}
          {columns.map((col) => (
            <View
              key={col.x}
              style={{ position: "absolute", left: col.x, top: col.y, bottom: 0, width: STEP, backgroundColor: c.foreground, opacity: 0.07 }}
            />
          ))}
          {segments.map(({ a, b }, i) => {
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            return (
              <View
                key={i}
                style={{
                  position: "absolute",
                  left: (a.x + b.x - len) / 2,
                  top: (a.y + b.y) / 2 - 0.75,
                  width: len,
                  height: 1.5,
                  backgroundColor: c.foreground,
                  transform: [{ rotate: `${Math.atan2(b.y - a.y, b.x - a.x)}rad` }],
                }}
              />
            );
          })}
        </View>
      </View>
      <Foot left={sizes.length ? `peak ${format(peak)}` : "no context data"} right={turns} theme={theme} />
      {props.divider}
      <Head label="Cache hit" value={`${at.hit}%`} theme={theme} />
      <View style={{ height: STRIP_H, marginTop: 6 }} {...box}>
        <View style={{ height: STRIP_H, pointerEvents: "none" }}>
          {marker}
          {groups.map((g, i) => (
            <View
              key={i}
              style={{
                position: "absolute",
                left: i * wide,
                bottom: 0,
                width: Math.max(1, wide - 1),
                height: Math.max(2, (g.hit / 100) * STRIP_H),
                backgroundColor: g.hit >= 90 ? HIT_NORMAL : HIT_LOW,
                opacity: g.hit >= 90 ? 0.45 : 1,
              }}
            />
          ))}
        </View>
      </View>
      <Foot
        theme={theme}
        left={
          <>
            <Text style={{ color: HIT_LOW }}>▮</Text> under 90%
          </>
        }
        right={turns}
      />
    </View>
  );
}
