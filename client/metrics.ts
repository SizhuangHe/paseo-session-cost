export type Tone = "default" | "ok" | "warning" | "danger";
export interface Metric {
  label: string;
  value: string;
  tone?: Tone;
}

export interface TokenCounts {
  input: number;
  output: number;
  /** For display, e.g. "72.5K". */
  inputText: string;
  outputText: string;
}

export interface SessionCost {
  /** Cost string as Paseo gave it, if any. */
  cost: string | null;
  /** Raw Tokens value, if any. */
  tokensRaw: string | null;
  /** Parsed token counts, if the Tokens value parsed. */
  tokens: TokenCounts | null;
  cache: { label: string; value: string; tone?: Tone } | null;
  /** Model id, for the list price. */
  model: string | null;
}

/** The daemon's format for token counts, plus B from 1000M up. */
export function fmtTokens(n: number): string {
  if (!(n > 0)) return "0";
  const count = Math.round(n);
  if (count < 1000) return String(count);
  const tenthsOfK = Math.round(count / 100);
  if (tenthsOfK < 10000) return `${(tenthsOfK / 10).toFixed(1)}K`;
  const tenthsOfM = Math.round(count / 100_000);
  if (tenthsOfM < 10000) return `${(tenthsOfM / 10).toFixed(1)}M`;
  return `${(count / 1_000_000_000).toFixed(2)}B`;
}

/** Parses "12.3K", "1.2M", "850" into a number; null if not one. */
export function parseCount(text: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([KM])?$/.exec(text.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "K" ? n * 1000 : m[2] === "M" ? n * 1_000_000 : n;
}

/** Parses "72.5K ↑ · 383.5K ↓". */
export function parseTokens(text: string): TokenCounts | null {
  const m = /^\s*(\S+)\s*↑\s*·\s*(\S+)\s*↓\s*$/.exec(text);
  if (!m) return null;
  const input = parseCount(m[1]);
  const output = parseCount(m[2]);
  if (input === null || output === null) return null;
  return { input, output, inputText: fmtTokens(input), outputText: fmtTokens(output) };
}

export function readSessionCost(
  metrics: readonly Metric[] | null | undefined,
  model: string | null = null,
): SessionCost {
  const list = Array.isArray(metrics) ? metrics : [];
  const find = (label: string) =>
    list.find((m) => m && m.label === label && typeof m.value === "string");
  const cost = find("Cost")?.value.trim() || null;
  const tokensRaw = find("Tokens")?.value.trim() || null;
  const cacheMetric = find("Cache (last turn)") ?? find("Cache (last reply)");
  return {
    cost,
    tokensRaw,
    tokens: tokensRaw ? parseTokens(tokensRaw) : null,
    cache: cacheMetric
      ? { label: cacheMetric.label, value: cacheMetric.value, tone: cacheMetric.tone }
      : null,
    model,
  };
}

/** Input, output and cache reads. */
export function totalTokens(t: TokenCounts, cacheReads = 0): number {
  return t.input + t.output + cacheReads;
}

export interface PillView {
  label: string;
  icon: "CircleDollarSign" | "Coins";
  title: string;
}

/** Total tokens, or the cost when there are no token counts. Null when there is nothing to show. */
export function pillView(s: SessionCost, cacheReads = 0): PillView | null {
  if (s.tokens) {
    return { label: `${fmtTokens(totalTokens(s.tokens, cacheReads))} tok`, icon: "Coins", title: "Session tokens" };
  }
  if (s.cost) {
    return { label: s.cost, icon: "CircleDollarSign", title: "Session cost (API-price estimate)" };
  }
  return null;
}

/** Card text: "Cache, last turn" from "Cache (last turn)". */
export function cacheRowLabel(label: string): string {
  const m = /^Cache \((.+)\)$/.exec(label);
  return m ? `Cache, ${m[1]}` : label;
}
