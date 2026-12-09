import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseKimiWire, parseGrokUsage, parseAntigravityTranscript, uriToPath, summarize, collect, projectName } from "../mods/agent-tokens/collect.mjs";

const DAY = 86_400_000;
// A fixed "now": 2026-12-09 15:00 local time.
const NOW = new Date(2026, 11, 9, 15, 0, 0).getTime();
const at = (daysAgo, hour = 12) => new Date(2026, 11, 9 - daysAgo, hour, 0, 0).getTime();

function kimiLine(obj) {
  return JSON.stringify(obj);
}

test("kimi: counts usage.record lines (turns and compaction calls), not step.end copies", () => {
  const usage = { inputOther: 100, output: 50, inputCacheRead: 1000, inputCacheCreation: 10 };
  const text = [
    kimiLine({ type: "usage.record", agentId: "main", model: "kimi-code/k3.1-pro", usageScope: "turn", time: at(0), usage }),
    kimiLine({ type: "context.append_loop_event", time: at(0), event: { type: "step.end", usage } }),
    kimiLine({ type: "usage.record", model: "kimi-code/k3.1-pro", usageScope: "session", time: at(1), usage: { inputOther: 7, output: 3 } }),
    kimiLine({ type: "message", text: "hello" }),
    "not json",
    "",
  ].join("\n");

  const records = parseKimiWire(text, "/work/app");

  assert.deepEqual(records, [
    { agent: "kimi", t: at(0), model: "kimi-code/k3.1-pro", project: "/work/app", input: 1110, output: 50, cacheRead: 1000, total: 1160 },
    { agent: "kimi", t: at(1), model: "kimi-code/k3.1-pro", project: "/work/app", input: 7, output: 3, cacheRead: 0, total: 10 },
  ]);
});

test("kimi: skips records with missing or bad numbers or time", () => {
  const text = [
    kimiLine({ type: "usage.record", usageScope: "turn", time: "x", usage: { output: 1 } }),
    kimiLine({ type: "usage.record", usageScope: "turn", time: at(0), usage: null }),
    kimiLine({ type: "usage.record", usageScope: "turn", time: at(0), usage: { output: -5, inputOther: "9" } }),
  ].join("\n");

  assert.deepEqual(parseKimiWire(text, null), []);
});

test("grok: one record per model per turn, from modelUsage", () => {
  const doc = {
    turns: [
      {
        endedAt: new Date(at(1)).toISOString(),
        primaryModelId: "grok-4.7",
        totalTokens: 999,
        modelUsage: {
          "grok-4.7": { inputTokens: 1000, outputTokens: 20, cachedReadTokens: 800, cacheCreationTokens: 0, totalTokens: 1020 },
          "grok-mini": { inputTokens: 10, outputTokens: 5, cachedReadTokens: 0, cacheCreationTokens: 0, totalTokens: 15 },
        },
      },
    ],
  };

  const records = parseGrokUsage(doc, "/work/api");

  assert.deepEqual(records, [
    { agent: "grok", t: at(1), model: "grok-4.7", project: "/work/api", input: 1000, output: 20, cacheRead: 800, total: 1020 },
    { agent: "grok", t: at(1), model: "grok-mini", project: "/work/api", input: 10, output: 5, cacheRead: 0, total: 15 },
  ]);
});

test("grok: a turn without modelUsage uses its own totals and primary model", () => {
  const doc = {
    turns: [
      { endedAt: new Date(at(2)).toISOString(), primaryModelId: "grok-4.7", inputTokens: 40, outputTokens: 2, cachedReadTokens: 30, totalTokens: 42 },
      { endedAt: "not a date", inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    ],
  };

  assert.deepEqual(parseGrokUsage(doc, null), [
    { agent: "grok", t: at(2), model: "grok-4.7", project: null, input: 40, output: 2, cacheRead: 30, total: 42 },
  ]);
});

test("grok: tolerates a document without turns", () => {
  assert.deepEqual(parseGrokUsage({}, null), []);
  assert.deepEqual(parseGrokUsage(null, null), []);
});

test("summarize: today, 7 and 30 local days, parts, top projects and models, 14 daily totals", () => {
  const rec = (daysAgo, total, extra = {}) => ({
    agent: "kimi", t: at(daysAgo), model: "k", project: "/w/a", input: total, output: 0, cacheRead: 0, total, ...extra,
  });
  const records = [
    rec(0, 5),
    { ...rec(0, 7), t: new Date(2026, 11, 9, 0, 0, 1).getTime() }, // just after midnight: today
    { ...rec(1, 11), t: new Date(2026, 11, 8, 23, 59, 59).getTime() }, // just before: yesterday
    rec(6, 100, { project: "/w/b", model: "m2" }),
    rec(7, 1000),
    rec(29, 10000),
    rec(30, 100000),
    { ...rec(0, 1), t: NOW + DAY }, // future: ignored
  ];

  const s = summarize(records, NOW);

  assert.equal(s.today, 12);
  assert.equal(s.d7, 123);
  assert.equal(s.d30, 11123);
  assert.deepEqual(s.parts30, { input: 11123, output: 0, cacheRead: 0 });
  assert.deepEqual(s.projects30, [["a", 11023], ["b", 100]]);
  assert.deepEqual(s.models30, [["k", 11023], ["m2", 100]]);
  assert.equal(s.daily.length, 14);
  assert.deepEqual(s.daily.at(-1), { day: "2026-12-09", total: 12 });
  assert.deepEqual(s.daily.at(-2), { day: "2026-12-08", total: 11 });
  assert.deepEqual(s.daily[0], { day: "2026-11-26", total: 0 });
});

test("projectName: last folder, ~ for home, (none) without one", () => {
  assert.equal(projectName("/Users/a/code/app", "/Users/a"), "app");
  assert.equal(projectName("/Users/a/code/app/", "/Users/a"), "app");
  assert.equal(projectName("/Users/a", "/Users/a"), "~");
  assert.equal(projectName(null, "/Users/a"), "(none)");
});

test("collect: reads both homes from disk and reports a missing one", async () => {
  const home = mkdtempSync(join(tmpdir(), "agent-tokens-"));
  const kimiSession = join(home, ".kimi-code", "sessions", "wd_app_1", "session_x");
  mkdirSync(join(kimiSession, "agents", "main"), { recursive: true });
  writeFileSync(join(kimiSession, "state.json"), JSON.stringify({ cwd: join(home, "app") }));
  writeFileSync(
    join(kimiSession, "agents", "main", "wire.jsonl"),
    kimiLine({ type: "usage.record", usageScope: "turn", model: "k3", time: at(0), usage: { inputOther: 1, output: 2, inputCacheRead: 3, inputCacheCreation: 0 } }) + "\n",
  );

  const result = await collect({ home, now: NOW });

  assert.equal(result.agents.kimi.found, true);
  assert.equal(result.agents.kimi.today, 6);
  assert.deepEqual(result.agents.kimi.projects30, [["app", 6]]);
  assert.equal(result.agents.grok.found, false);
  assert.equal(result.agents.grok.d30, 0);

  const grokSession = join(home, ".grok", "agent-host", "sessions", "s1");
  mkdirSync(grokSession, { recursive: true });
  writeFileSync(join(grokSession, "meta.json"), JSON.stringify({ workspacePaths: [join(home, "api")] }));
  writeFileSync(
    join(grokSession, "usage.json"),
    JSON.stringify({ turns: [{ endedAt: new Date(at(3)).toISOString(), primaryModelId: "g", inputTokens: 9, outputTokens: 1, cachedReadTokens: 0, totalTokens: 10 }] }),
  );
  writeFileSync(join(grokSession, "broken.json"), "{");

  const again = await collect({ home, now: NOW });

  assert.equal(again.agents.grok.found, true);
  assert.equal(again.agents.grok.d7, 10);
  assert.deepEqual(again.agents.grok.projects30, [["api", 10]]);
});

test("antigravity: PLANNER_RESPONSE steps, cache read added to input, others skipped", () => {
  const iso = (daysAgo, hour) => new Date(at(daysAgo, hour)).toISOString();
  const text = [
    JSON.stringify({ type: "USER_INPUT", created_at: iso(0, 9), content: "hi" }),
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: iso(0, 9), model: "gemini-4-neon-medium", input_tokens: 2193, cache_read_tokens: 15886, output_tokens: 369, thinking: "…" }),
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: iso(1, 9), input_tokens: 10, output_tokens: 2 }),
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "bad", input_tokens: 1, output_tokens: 1 }),
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: iso(0, 9), content: "no usage" }),
    JSON.stringify({ type: "GENERIC", created_at: iso(0, 9), input_tokens: 99 }),
    "not json",
  ].join("\n");

  assert.deepEqual(parseAntigravityTranscript(text, "/w/app"), [
    { agent: "antigravity", t: at(0, 9), model: "gemini-4-neon-medium", project: "/w/app", input: 18079, output: 369, cacheRead: 15886, total: 18448 },
    { agent: "antigravity", t: at(1, 9), model: "(unknown)", project: "/w/app", input: 10, output: 2, cacheRead: 0, total: 12 },
  ]);
});

test("uriToPath: file URIs to paths, anything else to null", () => {
  assert.equal(uriToPath("file:///Users/a/Agent%20Relay%20Hub"), "/Users/a/Agent Relay Hub");
  assert.equal(uriToPath("https://example.com/x"), null);
  assert.equal(uriToPath(42), null);
});

test("collect: reads Antigravity transcripts, with the project when the summaries database is readable", async () => {
  const home = mkdtempSync(join(tmpdir(), "agent-tokens-agy-"));
  const root = join(home, ".gemini", "antigravity-cli");
  const logs = join(root, "brain", "conv-1", ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, "transcript_full.jsonl"),
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: new Date(at(0)).toISOString(), model: "g", input_tokens: 5, cache_read_tokens: 5, output_tokens: 1 }) + "\n");
  mkdirSync(join(root, "brain", "conv-empty", "scratch"), { recursive: true });

  let sqlite = null;
  try { sqlite = await import("node:sqlite"); } catch {}
  if (sqlite) {
    const db = new sqlite.DatabaseSync(join(root, "conversation_summaries.db"));
    db.exec("create table conversation_summaries (conversation_id text, workspace_uris text)");
    db.prepare("insert into conversation_summaries values (?, ?)").run("conv-1", JSON.stringify(["file:///w/my%20app"]));
    db.close();
  }

  const result = await collect({ home, now: NOW });
  const a = result.agents.antigravity;

  assert.equal(a.found, true);
  assert.equal(a.today, 11);
  assert.deepEqual(a.projects30, [[sqlite ? "my app" : "(none)", 11]]);
  assert.deepEqual(result.errors, []);
});
