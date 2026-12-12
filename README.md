# Session cost

Session cost is a [Paseo](https://paseo.sh) plugin that shows what one agent session has cost and where its tokens went.
It adds a pill above the message box; press it for a card.

<img src="assets/card.png" alt="Session cost card with sample data: cost, tokens, context size and cache hit rate per turn" width="360">

## Why

Paseo keeps the session totals next to the context window gauge, so spend and context use are easy to mix up. Subscription models also report no cost at all. This plugin puts the session in its own card, and estimates a cost from the model's list price when there is none.

## Features

- **Cost and total tokens**: the total includes cache reads. Without a provider cost, it is estimated from the model maker's list price on [models.dev](https://models.dev).
- **Token split**: cache reads, new input and output, subagents and workflow agents included.
- **Context**: context size at each turn, so compactions show as drops.
- **Cache hit**: one bar per turn on the same x axis, orange under 90%.
- **Since compact**: a switch to show only the turns after the last compaction.

## Install

Needs Paseo 0.20.3 or newer. For OpenCode, Claude Code and Pi, the charts and cache reads come from the session record each writes on the daemon host; OpenCode also needs the `sqlite3` command there. For ACP agents such as Antigravity, Copilot and Cursor, the plugin records each turn's usage itself from the time it is installed.

Turn on plugins in Paseo first: Settings, Plugins, Enable plugins.

```sh
paseo plugin install git:https://github.com/SizhuangHe/paseo-session-cost.git
paseo plugin ls            # session-cost should be running
```

## Data

The plugin reads session records. The only file it writes is its per-turn log for ACP agents, which holds token counts and no text. Its only network request downloads the public price list. [OVERVIEW.md](OVERVIEW.md) lists what it reads and its limits.

## License

MIT, see [LICENSE](LICENSE).
