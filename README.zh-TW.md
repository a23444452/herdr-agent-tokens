# herdr-agent-tokens

[English](README.md) | 繁體中文

[Herdr](https://herdr.dev) 的 Grok、Kimi 和 Antigravity token 用量：今天、7 天、30 天，從它們在本機的 session 檔讀取。補上 [Agent Usage](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/agent-usage) 沒有涵蓋的 agent（Agent Usage 只支援 Claude Code 和 Codex）。

![herdr-agent-tokens](preview.png)

- **側邊區塊**（`role: "side"`）：每個 agent 一行（Antigravity 顯示為 `Agy`），例如 `Grok  today 18.0M  7d 28.0M  30d 28.0M`。點一下會打開對話框。每 5 分鐘更新一次。
- **對話框**（命令面板搜尋「Agent tokens」）：每個 agent 顯示今天／7 天／30 天的總量、30 天內輸入、快取讀取和輸出的比例、最近 14 天的長條圖，以及用量最多的專案和模型。右上角有 Refresh 按鈕。

只有 token 數：這三個 agent 都沒有在本機保存方案額度或價格，所以沒有百分比、預測或金額。

## 數字從哪裡來

`collect.mjs`（Node 18 以上）只讀這台電腦上的檔案：

| Agent | 檔案 | 取用的內容 |
|---|---|---|
| Kimi Code | `~/.kimi-code/sessions/*/*/agents/*/wire.jsonl`，以及該 session 的 `state.json` | 每一行 `usage.record`（`usageScope` 為 `turn` 的是每次模型呼叫，`session` 的是壓縮對話時的呼叫）：時間、模型、`inputOther`、`inputCacheRead`、`inputCacheCreation`、`output`；`step.end` 事件是同一份數字的重複，會略過。專案取 `state.json` 的 `cwd` |
| Grok Build | `~/.grok/agent-host/sessions/*/usage.json`、`meta.json` | 每一輪的 `endedAt` 和 `modelUsage`（`inputTokens`、`outputTokens`、`cachedReadTokens`、`totalTokens`）。專案取 `meta.json` 的 `workspacePaths[0]` |
| Antigravity CLI | `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript_full.jsonl`、`conversation_summaries.db` | 每個 `PLANNER_RESPONSE` 步驟的 `created_at`、`model`、`input_tokens`、`cache_read_tokens`（不含在 `input_tokens` 裡，所以要加上去）和 `output_tokens`。專案取 `conversation_summaries.db` 的第一個 `workspace_uris`，用 `node:sqlite`（Node 22.5 以上）唯讀開啟；沒有的話照樣計算用量，只是沒有專案 |

總量 = 輸入（含快取）+ 輸出；Grok 有記錄 `totalTokens` 時直接採用。日期依本機時區切分：「今天」從午夜起算，「7 天」「30 天」都包含今天。

Kimi 的 `wire.jsonl` 和 Antigravity 的 transcript 也包含對話內容：收集程式會讀過每一行，但只保留用量數字。不寫檔、不傳送、不記錄；不讀任何憑證；不連網。

## 安裝

```sh
git clone https://github.com/a23444452/herdr-agent-tokens && cd herdr-agent-tokens
dest=~/.config/herdr-app/mods/agent-tokens
if [ -e "$dest" ] || [ -L "$dest" ]; then
  echo "$dest exists; not installed" >&2
else
  cp -R mods/agent-tokens "$dest" && herdr-app check "$dest"
fi
```

（選用）側邊區塊：在你自己的版面（Herdr 內建版面是唯讀的，要先 clone 一份）裡加入，例如放在右側面板 Agent Usage 下方：

```json
{ "id": "agent-tokens", "type": "block", "content": { "mod": "agent-tokens", "props": { "role": "side" } }, "size": { "px": 66 } }
```

需要 `PATH` 上有 Node 18 以上的 `node`（要顯示 Antigravity 的專案名稱需 22.5 以上）。不會新增任何快捷鍵。

## 會碰到什麼

- mod 會執行 `node <app home>/mods/agent-tokens/collect.mjs`，並把結果存在 shared 值 `agent-tokens.snapshot`，讓每個複本都顯示最新數字。
- `collect.mjs` 只讀上面列出的檔案並輸出 JSON，不寫檔、不建立連線。

## 移除

從版面拿掉這個區塊，刪除 `~/.config/herdr-app/mods/agent-tokens/`。

## 測試

```sh
node --test tests/
herdr-app check mods/agent-tokens
```

## 授權

[MIT](LICENSE)。
