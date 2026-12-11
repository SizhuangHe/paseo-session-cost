import assert from "node:assert/strict";
import { fmtCost } from "../client/format";
import { cacheRowLabel, fmtTokens, parseTokens, pillView, readSessionCost } from "../client/metrics";
import { withEstimate } from "../client/estimate";
import { findPrice } from "../server/prices";
import { claudeSteps, piSteps, toPoints } from "../server/history";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

const claude = [
  { label: "Tokens", value: "72.5K ↑ · 383.5K ↓" },
  { label: "Cache (last turn)", value: "99%", tone: "ok" as const },
  { label: "Cost", value: "$155.43" },
];
const pi = [
  { label: "Tokens", value: "10.0K ↑ · 2.0K ↓" },
  { label: "Cache (last reply)", value: "80%" },
];

check("claude sample", () => {
  const s = readSessionCost(claude);
  assert.equal(s.cost, "$155.43");
  assert.deepEqual(s.tokens, { input: 72500, output: 383500, inputText: "72.5K", outputText: "383.5K" });
  assert.equal(s.cache?.value, "99%");
  assert.deepEqual(pillView(s), { label: "$155.43", icon: "CircleDollarSign", title: "Session cost (API-price estimate)" });
});
check("pi sample: token-only label", () => {
  const s = readSessionCost(pi);
  assert.equal(s.cost, null);
  assert.deepEqual(pillView(s), { label: "12.0K tok", icon: "Coins", title: "Session tokens" });
  assert.equal(s.cache?.label, "Cache (last reply)");
  assert.equal(cacheRowLabel(s.cache!.label), "Cache, last reply");
});
check("claude token-only total", () => {
  const s = readSessionCost(claude.slice(0, 2));
  assert.equal(pillView(s)?.label, "456.0K tok");
});
check("token total includes cache reads", () => {
  const s = readSessionCost([{ label: "Tokens", value: "8.4M ↑ · 498.1K ↓" }]);
  assert.equal(pillView(s, 116_300_000)?.label, "125.2M tok");
});
check("per-turn history", () => {
  const line = (o: unknown) => JSON.stringify(o);
  const reply = (id: string, input: number, read: number) =>
    line({ type: "assistant", message: { id, usage: { input_tokens: input, cache_read_input_tokens: read } } });
  const claude = [
    line({ type: "user", message: { content: "hi" } }),
    reply("1", 10, 0),
    reply("1", 10, 90),
    line({ type: "user", message: { content: [{ type: "tool_result" }] } }),
    reply("2", 0, 200),
    line({ type: "user", message: { content: "more" } }),
    reply("3", 50, 50),
    "{half",
  ].join("\n");
  assert.deepEqual(toPoints(claudeSteps(claude)), [{ context: 200, hit: 97, cacheRead: 290 }, { context: 100, hit: 50, cacheRead: 50 }]);
  const pi = [
    line({ type: "message", message: { role: "user" } }),
    line({ type: "message", message: { role: "assistant", usage: { input: 0, cacheRead: 0, cacheWrite: 0 } } }),
    line({ type: "message", message: { role: "assistant", usage: { input: 25, cacheRead: 75 } } }),
  ].join("\n");
  assert.deepEqual(toPoints(piSteps(pi)), [{ context: 100, hit: 75, cacheRead: 75 }]);
});
check("compaction marks the next point", () => {
  const steps = [null, { prompt: 900, cacheRead: 0 }, "compact" as const, { prompt: 100, cacheRead: 0 }];
  assert.deepEqual(toPoints(steps), [{ context: 900, hit: 0, cacheRead: 0 }, { context: 100, hit: 0, cacheRead: 0, compacted: true }]);
});
check("list price estimate", () => {
  const catalog = { google: { models: { g: { cost: { input: 3, output: 15, cache_read: 0.15 } } } } };
  const price = findPrice(catalog, "some-provider/g")!;
  assert.deepEqual(price, { input: 3, output: 15, cacheRead: 0.15 });
  assert.equal(findPrice(catalog, "other"), null);
  const s = readSessionCost([{ label: "Tokens", value: "1.0M ↑ · 1.0M ↓" }], "some-provider/g");
  assert.equal(withEstimate(s, 0, price).session.cost, "$18.00");
  assert.equal(withEstimate({ ...s, cost: "$0" }, 0, price).session.cost, "$18.00");
  assert.equal(withEstimate({ ...s, cost: "$2.00" }, 0, price).session.cost, "$2.00");
  assert.equal(withEstimate(s, 0, null).session.cost, null);
});
check("cost formats pass through", () => {
  for (const v of ["<$0.001", "$0.123", "$1.00"]) {
    assert.equal(readSessionCost([{ label: "Cost", value: v }]).cost, v);
  }
});
check("fmtTokens", () => {
  assert.equal(fmtTokens(0), "0");
  assert.equal(fmtTokens(-5), "0");
  assert.equal(fmtTokens(850), "850");
  assert.equal(fmtTokens(12345), "12.3K");
  assert.equal(fmtTokens(1_200_000), "1.2M");
  // Same boundaries as the daemon's formatMetricTokens.
  assert.equal(fmtTokens(999_949), "999.9K");
  assert.equal(fmtTokens(999_950), "1.0M");
});
check("parse 1.2M, 850, 0", () => {
  assert.deepEqual(parseTokens("1.2M ↑ · 850 ↓"), { input: 1_200_000, output: 850, inputText: "1.2M", outputText: "850" });
  assert.equal(parseTokens("0 ↑ · 0 ↓")?.input, 0);
  assert.equal(pillView(readSessionCost([{ label: "Tokens", value: "0 ↑ · 0 ↓" }]))?.label, "0 tok");
});
check("missing labels", () => {
  assert.equal(pillView(readSessionCost([{ label: "Cache (last turn)", value: "99%" }])), null);
  const s = readSessionCost([{ label: "Cost", value: "$2.00" }]);
  assert.equal(s.tokens, null);
  assert.equal(pillView(s)?.label, "$2.00");
});
check("empty / undefined / null / non-array", () => {
  for (const v of [[], undefined, null, "x" as never, {} as never]) {
    assert.equal(pillView(readSessionCost(v)), null);
  }
});
check("garbage strings", () => {
  const s = readSessionCost([{ label: "Tokens", value: "lots of tokens" }]);
  assert.equal(s.tokens, null);
  assert.equal(s.tokensRaw, "lots of tokens");
  assert.equal(pillView(s), null);
  assert.equal(parseTokens("abc ↑ · def ↓"), null);
  assert.equal(parseTokens(""), null);
  assert.equal(readSessionCost([{ label: "Cost", value: "  " }]).cost, null);
  assert.equal(readSessionCost([null as never, { label: 3, value: 4 } as never]).cost, null);
});
check("labels match exactly", () => {
  assert.equal(readSessionCost([{ label: "cost", value: "$1.00" }]).cost, null);
});

check("fmtCost", () => {
  assert.equal(fmtCost(0), "$0");
  assert.equal(fmtCost(0.0004), "<$0.001");
  assert.equal(fmtCost(0.0005), "$0.001");
  assert.equal(fmtCost(0.123456), "$0.123");
  assert.equal(fmtCost(0.9994), "$0.999");
  assert.equal(fmtCost(0.9995), "$1.00");
  assert.equal(fmtCost(1.7234), "$1.72");
  assert.equal(fmtCost(158.51), "$158.51");
});

if (!process.exitCode) console.log(`${passed} passed`);
