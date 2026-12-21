Session cost adds a pill above the message box with the total tokens the agent's session has used so far. Press it for a card with the cost and total tokens, the number of turns, cache reads, new input and output tokens, and the context size and cache hit rate of each turn, over all turns or since the last compaction.

It reads the agent's session metrics from the Paseo daemon through the plugin SDK. For turns, cache reads and the charts it also reads, read-only, the session record that OpenCode (through the `sqlite3` command), Claude Code or Pi wrote on the daemon host. To find that record it reads the agent's file under the Paseo home, then looks in the `~/.claude*` project folders, the OpenCode database or the Pi session file.

ACP agents (Antigravity, Copilot, Cursor and others) report no session totals and their records are not readable. For them an `agent.turn.after` hook reads the turn's token usage and context size from the agent snapshot and appends one line of numbers to `session-cost/turns/<agent id>.jsonl` under the Paseo home. It never stores message text.

When the provider reports no cost, or $0, it estimates one from the model maker's list price on models.dev. Its only network request downloads that public price list, at most once a day; nothing is stored or sent. The numbers refresh when a turn ends.

Limits:

- A cost is an API list price figure. It is not what a subscription bills.
- Tokens cover the whole session, including subagents and workflow agents: Claude transcripts under the session's `subagents/` folder, and OpenCode child sessions. The two charts show the main agent only.
- For Claude, a cost Claude Code reports counts from when its process started, so it can cover less than the tokens. Claude's output from transcripts can differ from Claude Code's own count.
- Input counts prompt tokens not read from cache, cache writes included.
- Estimates price cache writes as plain input and leave out long-context price tiers. The average cost per turn is shown for estimates only.
- A model with no list price shows a token count instead.
- Codex reports no session metrics and only the last model call's usage, so it gets no pill.
- ACP agents show data only for turns finished after the plugin was installed, and no compactions. Turns without a reported context size leave a gap in the context line.
- A new agent has no pill until its first turn finishes.
