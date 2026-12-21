import assert from "node:assert/strict";
import { fmtCost } from "../client/format";
import { cacheRowLabel, fmtTokens, parseTokens, pillView, readSessionCost } from "../client/metrics";
import { withEstimate } from "../client/estimate";
import { group } from "../client/turn-groups";
import { findPrice } from "../server/prices";
import { claudeSteps, claudeUsage, loggedPoints, piSteps, readHistory, toPoints } from "../server/history";
import { TurnLog, fromUsage, logsProvider, parseTurns, readTurns } from "../server/turn-log";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
check("ACP turn log: providers, usage, points", () => {
  for (const p of ["antigravity", "copilot", "cursor"]) assert.equal(logsProvider(p), true);
  for (const p of ["claude", "claude-personal", "codex", "pi", "pi-mistral-studio", "omp", "opencode"]) {
    assert.equal(logsProvider(p), false);
  }
  assert.equal(fromUsage(null, 1), null);
  assert.equal(fromUsage({ contextWindowUsedTokens: 5 }, 1), null);
  assert.deepEqual(fromUsage({ inputTokens: 10, cachedInputTokens: 90, outputTokens: 3, contextWindowUsedTokens: 120 }, 7), {
    t: 7, input: 10, cachedInput: 90, output: 3, context: 120,
  });
  const turns = parseTurns('{"t":1,"input":10,"cachedInput":90,"output":3}\n{half\n{"t":2,"input":0,"cachedInput":0,"output":1}\n');
  assert.equal(turns.length, 2);
  // A turn without prompt tokens has no hit rate and is left out of the charts. A turn without a
  // reported context size keeps a gap rather than its prompt total, which spans many model calls.
  assert.deepEqual(loggedPoints(turns), [{ context: null, hit: 90, cacheRead: 90 }]);
  assert.equal(loggedPoints(parseTurns('{"t":1,"input":10,"cachedInput":90,"output":3,"context":42}'))[0]!.context, 42);
});
check("claude usage: one entry per reply, cache writes count as input", () => {
  const line = (id: string, u: object) => JSON.stringify({ type: "assistant", message: { id, usage: u } });
  const u = claudeUsage([line("1", { input_tokens: 1, cache_creation_input_tokens: 4, output_tokens: 2 }), line("1", { input_tokens: 1, cache_creation_input_tokens: 4, output_tokens: 2 }), line("2", { cache_read_input_tokens: 9, output_tokens: 3 })].join("\n"));
  assert.deepEqual([...u.values()], [{ input: 5, output: 2, cacheRead: 0 }, { input: 0, output: 3, cacheRead: 9 }]);
});
check("chart groups keep the last known context", () => {
  const p = (context: number | null, hit: number) => ({ context, hit, cacheRead: 0 });
  assert.deepEqual(group([p(null, 90), p(null, 50), p(10, 99), p(null, 98)], 2), [{ context: null, hit: 50 }, { context: 10, hit: 98 }]);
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
  assert.equal(fmtTokens(999_949_999), "999.9M");
  assert.equal(fmtTokens(999_950_000), "1.00B");
  assert.equal(fmtTokens(1_781_700_000), "1.78B");
});
check("parse 1.2M, 850, 0", () => {
  assert.deepEqual(parseTokens("1.2M ↑ · 850 ↓"), { input: 1_200_000, output: 850, inputText: "1.2M", outputText: "850" });
  assert.equal(parseTokens("0 ↑ · 0 ↓")?.input, 0);
  assert.equal(parseTokens("1200.0M ↑ · 850 ↓")?.inputText, "1.20B");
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

async function asyncTests() {
  const home = await mkdtemp(join(tmpdir(), "sc-test-"));
  process.env.PASEO_HOME = home;
  try {
    const written: string[] = [];
    const log = new TurnLog((id) => written.push(id));
    const turn = { t: 1, input: 1, cachedInput: 9, output: 2 };
    await log.record("a", turn);
    await log.record("a", { ...turn, t: 2 }); // Same tokens: no new report, skipped.
    await log.record("a", { ...turn, t: 3, output: 5 });
    await log.record("../x", turn); // Unsafe id: ignored.
    assert.deepEqual((await readTurns("a")).map((x) => x.t), [1, 3]);
    assert.deepEqual(written, ["a", "a"]);
    // A new process reads the last line before deciding.
    await new TurnLog().record("a", { ...turn, t: 4, output: 5 });
    assert.equal((await readFile(join(home, "session-cost", "turns", "a.jsonl"), "utf8")).trim().split("\n").length, 2);
    passed++;
    console.log("ok   turn log: append, skip repeats, ids");

    // A Claude session: main transcript plus subagent and workflow agent transcripts.
    const claudeHome = join(home, ".claude-test");
    const project = join(claudeHome, "projects", "p");
    await mkdir(join(project, "s1", "subagents", "workflows", "wf_1"), { recursive: true });
    await mkdir(join(home, "agents", "x"), { recursive: true });
    await writeFile(join(home, "agents", "x", "ag1.json"), JSON.stringify({ persistence: { sessionId: "s1" } }));
    const reply = (id: string, read: number) =>
      JSON.stringify({ type: "assistant", message: { id, usage: { input_tokens: 10, cache_read_input_tokens: read, output_tokens: 1 } } });
    const user = JSON.stringify({ type: "user", message: { content: "hi" } });
    await writeFile(join(project, "s1.jsonl"), [user, reply("m1", 90), user, reply("m2", 190)].join("\n"));
    await writeFile(join(project, "s1", "subagents", "agent-a.jsonl"), reply("a1", 1000));
    await writeFile(join(project, "s1", "subagents", "workflows", "wf_1", "agent-b.jsonl"), reply("b1", 5000));
    process.env.CLAUDE_CONFIG_DIR = claudeHome;
    const h = await readHistory("ag1");
    assert.equal(h.points.length, 2); // Charts: main agent only.
    assert.deepEqual(h.totals, { input: 40, output: 4, cacheRead: 6280 });
    passed++;
    console.log("ok   claude totals include subagents and workflows");
  } catch (e) {
    console.log(`FAIL turn log: ${(e as Error).message}`);
    process.exitCode = 1;
  } finally {
    delete process.env.PASEO_HOME;
    delete process.env.CLAUDE_CONFIG_DIR;
  }
}

void asyncTests().then(() => {
  if (!process.exitCode) console.log(`${passed} passed`);
});
