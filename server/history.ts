import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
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
function openCodeDb(): string {
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode", "opencode.db");
}

async function sqliteJson(sql: string): Promise<Row[]> {
  const { stdout } = await run("sqlite3", ["-readonly", "-json", openCodeDb(), sql], { maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim() ? JSON.parse(stdout) : [];
}

/**
 * The session's counters plus those of its child sessions (subagents), at any depth. A parent's counters
 * cover its own messages only. `sessionId` must already be validated.
 */
async function openCodeTotals(sessionId: string): Promise<Totals> {
  const sql = `with recursive tree(id) as (select '${sessionId}' union select s.id from session_v2 s join tree on s.parent_id = tree.id)
    select coalesce(sum(tokens_input + tokens_cache_write), 0) as input, coalesce(sum(tokens_output + tokens_reasoning), 0) as output,
    coalesce(sum(tokens_cache_read), 0) as cacheRead from session_v2 where id in tree`;
  const [row] = await sqliteJson(sql);
  return { input: n(row?.input), output: n(row?.output), cacheRead: n(row?.cacheRead) };
}

async function openCodeSteps(sessionId: string): Promise<Step[]> {
  const t = (path: string) => `coalesce(json_extract(data,'$.tokens.${path}'),0)`;
  const sql = `select type, ${t("input")} as input, ${t("cache.read")} as r, ${t("cache.write")} as w
    from session_message where session_id='${sessionId}' and type in ('assistant','idle','compaction') order by seq`;
  const rows = await sqliteJson(sql);
  return rows.map((x) => {
    if (x.type === "idle") return null;
    if (x.type === "compaction") return "compact";
    return { prompt: n(x.input) + n(x.r) + n(x.w), cacheRead: n(x.r) };
  });
}

/** The first `<root>/<dir>/<name>` that exists. */
async function findIn(root: string, name: string): Promise<string | null> {
  for (const dir of await readdir(root).catch(() => [])) {
    const path = join(root, dir, name);
    if (await stat(path).then((s) => s.isFile(), () => false)) return path;
  }
  return null;
}

/**
 * Parses a file once per size and modification time. Claude transcripts reach hundreds of MB, and the
 * card asks again after every turn.
 */
function memo<T>(parse: (text: string) => T): (path: string) => Promise<T> {
  const cache = new Map<string, { size: number; mtimeMs: number; value: T }>();
  return async (path) => {
    const st = await stat(path);
    const hit = cache.get(path);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.value;
    const value = parse(await readFile(path, "utf8"));
    cache.set(path, { size: st.size, mtimeMs: st.mtimeMs, value });
    return value;
  };
}

/** Token use of each reply in a Claude transcript, by message id. Every line of one reply repeats its usage. */
export function claudeUsage(text: string): Map<string, Totals> {
  const out = new Map<string, Totals>();
  for (const r of jsonLines(text)) {
    const u = r.type === "assistant" ? r.message?.usage : null;
    if (!u || r.message.id === undefined) continue;
    out.set(String(r.message.id), {
      input: n(u.input_tokens) + n(u.cache_creation_input_tokens),
      output: n(u.output_tokens),
      cacheRead: n(u.cache_read_input_tokens),
    });
  }
  return out;
}

const claudeStepsOf = memo(claudeSteps);
const claudeUsageOf = memo(claudeUsage);

/** The main transcript plus every subagent and workflow agent transcript under `<session>/subagents/`. */
async function claudeTotals(mainPath: string): Promise<Totals> {
  const dir = join(mainPath.replace(/\.jsonl$/, ""), "subagents");
  const nested = await readdir(dir, { recursive: true }).catch(() => [] as string[]);
  const files = [mainPath, ...nested.filter((f) => f.endsWith(".jsonl")).map((f) => join(dir, f))];
  const replies = new Map<string, Totals>();
  for (const file of files) {
    for (const [id, use] of await claudeUsageOf(file).catch(() => new Map<string, Totals>())) replies.set(id, use);
  }
  return sumTotals(replies.values());
}

function sumTotals(items: Iterable<Totals>): Totals {
  const t = { input: 0, output: 0, cacheRead: 0 };
  for (const x of items) {
    t.input += x.input;
    t.output += x.output;
    t.cacheRead += x.cacheRead;
  }
  return t;
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

interface SessionRecord {
  points: TurnPoint[];
  totals: Totals | null;
}

/** Per-turn points (main agent) and whole-session totals from the provider's session record. */
export async function readRecord(agentId: string): Promise<SessionRecord> {
  const none = { points: [], totals: null };
  if (!SAFE_ID.test(agentId)) return none;
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const recordPath = await findIn(join(home, "agents"), `${agentId}.json`);
  const record = recordPath ? await readFile(recordPath, "utf8") : null;
  const persistence = record ? JSON.parse(record).persistence : null;
  const { sessionId, nativeHandle } = persistence ?? {};
  // Pi has no subagents, and Paseo's totals cover the session: no totals here.
  if (typeof nativeHandle === "string" && nativeHandle.endsWith(".jsonl")) {
    return { points: toPoints(piSteps(await readFile(nativeHandle, "utf8"))), totals: null };
  }
  if (typeof sessionId !== "string" || !SAFE_ID.test(sessionId)) return none;
  if (sessionId.startsWith("ses_")) {
    const [steps, totals] = await Promise.all([openCodeSteps(sessionId), openCodeTotals(sessionId)]);
    return { points: toPoints(steps), totals };
  }
  // Claude profiles each have their own config directory, by convention ~/.claude*.
  const profiles = (await readdir(homedir()).catch(() => [])).filter((d) => d.startsWith(".claude"));
  for (const root of [process.env.CLAUDE_CONFIG_DIR, ...profiles.map((d) => join(homedir(), d))]) {
    if (!root) continue;
    const path = await findIn(join(root, "projects"), `${sessionId}.jsonl`);
    if (path) {
      const [steps, totals] = await Promise.all([claudeStepsOf(path), claudeTotals(path)]);
      return { points: toPoints(steps), totals };
    }
  }
  return none;
}

export function loggedPoints(turns: LoggedTurn[]): TurnPoint[] {
  return turns.flatMap((t) => {
    const prompt = t.input + t.cachedInput;
    if (prompt <= 0) return [];
    return [{ context: t.context ?? prompt, hit: Math.round((100 * t.cachedInput) / prompt), cacheRead: t.cachedInput }];
  });
}

/** The session record when there is one; otherwise this plugin's own turn log. */
export async function readHistory(agentId: string): Promise<SessionRecord> {
  const record = await readRecord(agentId);
  if (record.points.length > 0 || record.totals) return record;
  const turns = await readTurns(agentId);
  if (turns.length === 0) return record;
  const totals = sumTotals(turns.map((t) => ({ input: t.input, output: t.output, cacheRead: t.cachedInput })));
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
