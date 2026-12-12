import type { TurnPoint } from "../shared/history";

/**
 * One point per turn, or per group of turns in a long session. A group keeps its last context size,
 * so a compaction stays a drop, and its lowest hit rate, so a miss is not averaged away.
 */
export function group(points: TurnPoint[], slots: number): { context: number | null; hit: number }[] {
  const n = Math.min(points.length, slots);
  return Array.from({ length: n }, (_, i) => {
    const part = points.slice(Math.floor((i * points.length) / n), Math.floor(((i + 1) * points.length) / n));
    const known = part.filter((p) => p.context !== null);
    return { context: known.at(-1)?.context ?? null, hit: Math.min(...part.map((p) => p.hit)) };
  });
}
