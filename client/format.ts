/** Cost for a stat: "$0", "<$0.001", "$0.123", "$1.72". */
export function fmtCost(usd: number): string {
  if (!(usd > 0)) return "$0";
  if (usd < 0.0005) return "<$0.001";
  if (usd < 0.9995) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
