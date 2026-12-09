# herdr-agent-tokens

English | [繁體中文](README.zh-TW.md)

Grok, Kimi and Antigravity token usage for [Herdr](https://herdr.dev): today, 7 days and 30 days, read from their local session files. It fills the gap next to [Agent Usage](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/agent-usage), which covers Claude Code and Codex.

![herdr-agent-tokens](preview.png)

- **Side block** (`role: "side"`): one line per agent (Antigravity shows as `Agy`) — `Grok  today 18.0M  7d 28.0M  30d 28.0M`. Click it for the dialog. Refreshes every 5 minutes.
- **Dialog** ("Agent tokens" in the command palette): per agent, today / 7 / 30 days, the 30-day split of input, cache read and output, a 14-day bar chart, and the top projects and models. A Refresh button.

Tokens only: none of the three stores its plan limits or prices locally, so there are no percentages, forecasts or dollars.

## Where the numbers come from

`collect.mjs` (Node 18+) reads, on this computer only:

| Agent | Files | What it takes |
|---|---|---|
| Kimi Code | `~/.kimi-code/sessions/*/*/agents/*/wire.jsonl`, the session's `state.json` | every `usage.record` line (`usageScope` `turn` for model steps, `session` for compaction calls): time, model, `inputOther`, `inputCacheRead`, `inputCacheCreation`, `output`; `step.end` events repeat the turn numbers and are skipped. Project: `state.json` `cwd` |
| Grok Build | `~/.grok/agent-host/sessions/*/usage.json`, `meta.json` | each turn's `endedAt` and `modelUsage` (`inputTokens`, `outputTokens`, `cachedReadTokens`, `totalTokens`). Project: `meta.json` `workspacePaths[0]` |
| Antigravity CLI | `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript_full.jsonl`, `conversation_summaries.db` | each `PLANNER_RESPONSE` step's `created_at`, `model`, `input_tokens`, `cache_read_tokens` (apart from `input_tokens`, so added to it) and `output_tokens`. Project: the first `workspace_uris` entry in `conversation_summaries.db`, opened read-only with `node:sqlite` (Node 22.5+); without it the usage still counts, without a project |

Total = input (cached included) + output; Grok's own `totalTokens` when present. Days are local calendar days: today since midnight, 7 days including today, 30 likewise.

Kimi's `wire.jsonl` and Antigravity's transcript also hold the conversation: the collector reads each line but keeps only the usage numbers. Nothing is written, sent or logged; no credentials are read; no network.

## Install

```sh
git clone https://github.com/a23444452/herdr-agent-tokens && cd herdr-agent-tokens
dest=~/.config/herdr-app/mods/agent-tokens
if [ -e "$dest" ] || [ -L "$dest" ]; then
  echo "$dest exists; not installed" >&2
else
  cp -R mods/agent-tokens "$dest" && herdr-app check "$dest"
fi
```

Optional, the side block: in your own layout (clone a shipped one first; Herdr's own are read-only), add for example under Agent Usage in the right panel:

```json
{ "id": "agent-tokens", "type": "block", "content": { "mod": "agent-tokens", "props": { "role": "side" } }, "size": { "px": 66 } }
```

Needs `node` 18 or later on `PATH` (22.5 or later for Antigravity's project names). No keys are added.

## What it touches

- The mod runs `node <app home>/mods/agent-tokens/collect.mjs` and keeps the result in the shared value `agent-tokens.snapshot`, so every copy shows the latest numbers.
- `collect.mjs` reads the files above and prints JSON. It does not write files or open connections.

## Remove

Remove the block from your layout and delete `~/.config/herdr-app/mods/agent-tokens/`.

## Test

```sh
node --test tests/
herdr-app check mods/agent-tokens
```

## License

[MIT](LICENSE).
