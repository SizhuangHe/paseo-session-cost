import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";

/**
 * Per-turn usage for agents whose provider writes no session record this plugin can read and reports no
 * session totals: ACP agents such as Antigravity, Copilot and Cursor. Their `lastUsage` holds the turn's
 * own tokens (ACP's prompt response) and the context occupancy (ACP's usage_update). Only numbers are kept.
 */
export interface LoggedTurn {
  t: number;
  input: number;
  cachedInput: number;
  output: number;
  /** Context window tokens in use at the end of the turn, when the provider reported it. */
  context?: number;
}

/** Providers with their own session record or totals, or (Codex) only the last call's usage. */
const SKIP = ["claude", "codex", "pi", "omp", "opencode"];

export function logsProvider(provider: string): boolean {
  return !SKIP.some((base) => provider === base || provider.startsWith(`${base}-`));
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/;
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

export function turnLogDir(): string {
  return join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "session-cost", "turns");
}

/** The turn to log from a snapshot's `lastUsage`; null without token numbers. */
export function fromUsage(lastUsage: unknown, t: number): LoggedTurn | null {
  if (typeof lastUsage !== "object" || lastUsage === null) return null;
  const u = lastUsage as Record<string, unknown>;
  const input = num(u.inputTokens);
  const cachedInput = num(u.cachedInputTokens);
  const output = num(u.outputTokens);
  if (input === undefined && cachedInput === undefined && output === undefined) return null;
  const context = num(u.contextWindowUsedTokens);
  return { t, input: input ?? 0, cachedInput: cachedInput ?? 0, output: output ?? 0, ...(context !== undefined ? { context } : {}) };
}

const same = (a: LoggedTurn, b: LoggedTurn) => a.input === b.input && a.cachedInput === b.cachedInput && a.output === b.output;

export function parseTurns(text: string): LoggedTurn[] {
  const out: LoggedTurn[] = [];
  for (const line of text.split("\n")) {
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(line);
    } catch {
      continue; // Empty or half-written line.
    }
    const usage = { inputTokens: o.input, cachedInputTokens: o.cachedInput, outputTokens: o.output, contextWindowUsedTokens: o.context };
    const turn = fromUsage(usage, num(o.t) ?? 0);
    if (turn) out.push(turn);
  }
  return out;
}

export async function readTurns(agentId: string): Promise<LoggedTurn[]> {
  if (!SAFE_ID.test(agentId)) return [];
  const text = await readFile(join(turnLogDir(), `${agentId}.jsonl`), "utf8").catch(() => "");
  return parseTurns(text);
}

/**
 * Appends one line per finished turn. A turn whose tokens equal the previous line's brought no new report
 * (a failed or cancelled turn) and is skipped. Calls for one agent run in order.
 */
export class TurnLog {
  private last = new Map<string, LoggedTurn | null>();
  private queue = new Map<string, Promise<void>>();

  constructor(private readonly onWrite: (agentId: string) => void = () => {}) {}

  record(agentId: string, turn: LoggedTurn): Promise<void> {
    if (!SAFE_ID.test(agentId)) return Promise.resolve();
    const run = (this.queue.get(agentId) ?? Promise.resolve()).then(async () => {
      if (!this.last.has(agentId)) this.last.set(agentId, (await readTurns(agentId)).at(-1) ?? null);
      const prev = this.last.get(agentId);
      if (prev && same(prev, turn)) return;
      await mkdir(turnLogDir(), { recursive: true });
      await appendFile(join(turnLogDir(), `${agentId}.jsonl`), `${JSON.stringify(turn)}\n`);
      this.last.set(agentId, turn);
      this.onWrite(agentId);
    });
    this.queue.set(agentId, run.catch(() => {}));
    return run;
  }
}

const READ_TIMEOUT_MS = 10_000;

/** Logs each finished turn of a logged provider. Work runs detached; a failure costs one log line. */
export function registerTurnLog(server: PluginServerContext, log: TurnLog): () => void {
  return server.addHook("agent.turn.after", async ({ agent }, { paseo }) => {
    if (agent.background || !logsProvider(agent.provider)) return;
    void (async () => {
      try {
        const timeout = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("timeline read timed out")), READ_TIMEOUT_MS).unref?.(),
        );
        const page = await Promise.race([
          paseo.agents.ref(agent.id).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true }),
          timeout,
        ]);
        const turn = fromUsage((page as { agent?: { lastUsage?: unknown } | null }).agent?.lastUsage, Date.now());
        if (turn) await log.record(agent.id, turn);
      } catch (e) {
        console.error("[session-cost] turn log failed", String(e));
      }
    })();
  });
}
