import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sessionCostHistory, type Totals, type TurnPoint } from "../shared/history";
import { type LoggedTurn, readTurns } from "./turn-log";

const run = promisify(execFile);

/** A transcript, reduced to turn starts (null), compactions and model requests. */
export type Step = { prompt: number; cacheRead: number } | "compact" | null;

type Row = Record<string, any>;

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function toPoints(steps: Iterable<Step>): TurnPoint[] {
  const out: TurnPoint[] = [];
  let context = 0;
  let prompt = 0;
  let read = 0;
  let compacted = false;
  const close = () => {
    if (prompt > 0) {
      out.push({ context, hit: Math.round((100 * read) / prompt), cacheRead: read, ...(compacted ? { compacted } : {}) });
      compacted = false;
    }
    prompt = read = 0;
  };
  for (const s of steps) {
    if (s === null) close();
    else if (s === "compact") {
      // A compaction inside a turn: the turn so far belongs to the old context.
      close();
      compacted = true;
    } else if (s.prompt > 0) {
      context = s.prompt;
      prompt += s.prompt;
      read += s.cacheRead;
    }
  }
  close();
  return out;
}

function jsonLines(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o === "object") rows.push(o);
    } catch {
      // A half-written last line.
    }
  }
  return rows;
}

/** Claude writes one line per content block, all with the same message id and usage. */
export function claudeSteps(text: string): Step[] {
  const steps: Step[] = [];
  const at = new Map<string, number>();
  for (const r of jsonLines(text)) {
    if (r.isSidechain) continue;
    const content = r.message?.content;
    if (r.type === "user") {
      if (r.isCompactSummary) steps.push("compact");
      const toolResult = Array.isArray(content) && content.some((c: Row) => c?.type === "tool_result");
      if (!r.isMeta && !r.isCompactSummary && !toolResult) steps.push(null);
      continue;
    }
    const u = r.type === "assistant" ? r.message?.usage : null;
    if (!u) continue;
    const cacheRead = n(u.cache_read_input_tokens);
    const step = { prompt: n(u.input_tokens) + n(u.cache_creation_input_tokens) + cacheRead, cacheRead };
    const id = String(r.message.id);
    const i = at.get(id);
    if (i === undefined) at.set(id, steps.push(step) - 1);
    else steps[i] = step;
  }
  return steps;
}

export function piSteps(text: string): Step[] {
  const steps: Step[] = [];
  for (const r of jsonLines(text)) {
    if (r.type === "compaction") steps.push("compact");
    if (r.type !== "message") continue;
    if (r.message?.role === "user") steps.push(null);
    const u = r.message?.role === "assistant" ? r.message.usage : null;
    if (u) steps.push({ prompt: n(u.input) + n(u.cacheRead) + n(u.cacheWrite), cacheRead: n(u.cacheRead) });
  }
  return steps;
}

/** `sessionId` must already be validated: it goes into the SQL text. */
async function openCodeSteps(sessionId: string): Promise<Step[]> {
  const db = join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode", "opencode.db");
  const t = (path: string) => `coalesce(json_extract(data,'$.tokens.${path}'),0)`;
  const sql = `select type, ${t("input")} as input, ${t("cache.read")} as r, ${t("cache.write")} as w
    from session_message where session_id='${sessionId}' and type in ('assistant','idle','compaction') order by seq`;
  const { stdout } = await run("sqlite3", ["-readonly", "-json", db, sql], { maxBuffer: 64 * 1024 * 1024 });
  const rows: Row[] = stdout.trim() ? JSON.parse(stdout) : [];
  return rows.map((x) => {
    if (x.type === "idle") return null;
    if (x.type === "compaction") return "compact";
    return { prompt: n(x.input) + n(x.r) + n(x.w), cacheRead: n(x.r) };
  });
}

/** The first `<root>/<dir>/<name>` that can be read. */
async function findIn(root: string, name: string): Promise<string | null> {
  for (const dir of await readdir(root).catch(() => [])) {
    const text = await readFile(join(root, dir, name), "utf8").catch(() => null);
    if (text !== null) return text;
  }
  return null;
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

/** Per-turn points from the session record the agent's provider wrote; empty when there is none. */
export async function readRecord(agentId: string): Promise<TurnPoint[]> {
  if (!SAFE_ID.test(agentId)) return [];
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const record = await findIn(join(home, "agents"), `${agentId}.json`);
  const persistence = record ? JSON.parse(record).persistence : null;
  const { sessionId, nativeHandle } = persistence ?? {};
  if (typeof nativeHandle === "string" && nativeHandle.endsWith(".jsonl")) {
    return toPoints(piSteps(await readFile(nativeHandle, "utf8")));
  }
  if (typeof sessionId !== "string" || !SAFE_ID.test(sessionId)) return [];
  if (sessionId.startsWith("ses_")) return toPoints(await openCodeSteps(sessionId));
  // Claude profiles each have their own config directory, by convention ~/.claude*.
  const profiles = (await readdir(homedir()).catch(() => [])).filter((d) => d.startsWith(".claude"));
  for (const root of [process.env.CLAUDE_CONFIG_DIR, ...profiles.map((d) => join(homedir(), d))]) {
    if (!root) continue;
    const text = await findIn(join(root, "projects"), `${sessionId}.jsonl`);
    if (text !== null) return toPoints(claudeSteps(text));
  }
  return [];
}

export function loggedPoints(turns: LoggedTurn[]): TurnPoint[] {
  return turns.flatMap((t) => {
    const prompt = t.input + t.cachedInput;
    if (prompt <= 0) return [];
    return [{ context: t.context ?? prompt, hit: Math.round((100 * t.cachedInput) / prompt), cacheRead: t.cachedInput }];
  });
}

/** The session record when there is one; otherwise this plugin's own turn log, with its totals. */
export async function readHistory(agentId: string): Promise<{ points: TurnPoint[]; totals: Totals | null }> {
  const points = await readRecord(agentId);
  if (points.length > 0) return { points, totals: null };
  const turns = await readTurns(agentId);
  if (turns.length === 0) return { points, totals: null };
  const totals = turns.reduce((a, t) => ({ input: a.input + t.input, output: a.output + t.output }), { input: 0, output: 0 });
  return { points: loggedPoints(turns), totals };
}

/** Serves history; `notify` pushes it again to an agent's subscribers after its turn log grows. */
export function registerHistory(server: PluginServerContext): { notify: (agentId: string) => void } {
  const subs = new Map<string, Set<() => void>>();
  server.handle(sessionCostHistory, ({ agentId }, { push, signal }) => {
    const send = () =>
      void readHistory(agentId)
        .then((event) => {
          if (!signal.aborted) return push(event);
        })
        .catch((e) => console.error("[session-cost] history read failed", String(e)));
    const set = subs.get(agentId) ?? new Set();
    subs.set(agentId, set.add(send));
    signal.addEventListener(
      "abort",
      () => {
        set.delete(send);
        if (set.size === 0) subs.delete(agentId);
      },
      { once: true },
    );
    send();
  });
  return { notify: (agentId) => subs.get(agentId)?.forEach((send) => send()) };
}
