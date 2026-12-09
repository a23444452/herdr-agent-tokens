// Grok, Kimi and Antigravity token usage from their local session files, summed by local day.
// Run with Node 18+: prints one JSON document on stdout. Reads only; no network.
//
//   Kimi Code: ~/.kimi-code/sessions/<dir>/<session>/agents/<agent>/wire.jsonl
//     every "usage.record" line (time ms, model, usage{inputOther, output, inputCacheRead,
//     inputCacheCreation}): usageScope "turn" for each model step, "session" for a compaction
//     call. "step.end" events repeat the turn numbers and are skipped. The session's cwd comes
//     from <session>/state.json.
//   Grok Build: ~/.grok/agent-host/sessions/<id>/usage.json turns[] (endedAt, modelUsage) and
//     <id>/meta.json workspacePaths[0] for the project.
//   Antigravity CLI: ~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/
//     transcript_full.jsonl "PLANNER_RESPONSE" steps (created_at, model, input_tokens,
//     cache_read_tokens apart from input_tokens, output_tokens). The project is the first of
//     conversation_summaries.db workspace_uris, read with node:sqlite (Node 22.5+) when present.

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const TOP = 8;
const DAILY_DAYS = 14;

const count = (v) => (v === undefined ? 0 : Number.isFinite(v) && v >= 0 ? v : NaN);

export function parseKimiWire(text, project) {
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.includes('"usage.record"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o?.type !== "usage.record") continue;
    const u = o.usage;
    if (!u || typeof u !== "object" || !Number.isFinite(o.time)) continue;
    const parts = [count(u.inputOther), count(u.inputCacheRead), count(u.inputCacheCreation), count(u.output)];
    if (parts.some(Number.isNaN)) continue;
    const [other, cacheRead, cacheCreate, output] = parts;
    const input = other + cacheRead + cacheCreate;
    out.push({ agent: "kimi", t: o.time, model: typeof o.model === "string" ? o.model : "(unknown)", project, input, output, cacheRead, total: input + output });
  }
  return out;
}

function grokRecord(t, model, project, u) {
  const parts = [count(u.inputTokens), count(u.outputTokens), count(u.cachedReadTokens)];
  if (parts.some(Number.isNaN)) return null;
  const [input, output, cacheRead] = parts;
  const total = Number.isFinite(u.totalTokens) && u.totalTokens >= 0 ? u.totalTokens : input + output;
  return { agent: "grok", t, model, project, input, output, cacheRead, total };
}

export function parseGrokUsage(doc, project) {
  const turns = Array.isArray(doc?.turns) ? doc.turns : [];
  const out = [];
  for (const turn of turns) {
    const t = Date.parse(turn?.endedAt);
    if (!Number.isFinite(t)) continue;
    const byModel = turn.modelUsage && typeof turn.modelUsage === "object" ? Object.entries(turn.modelUsage) : [];
    const entries = byModel.length ? byModel : [[typeof turn.primaryModelId === "string" ? turn.primaryModelId : "(unknown)", turn]];
    for (const [model, u] of entries) {
      const r = u && typeof u === "object" ? grokRecord(t, model, project, u) : null;
      if (r) out.push(r);
    }
  }
  return out;
}

export function parseAntigravityTranscript(text, project) {
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.includes('"PLANNER_RESPONSE"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o?.type !== "PLANNER_RESPONSE" || o.input_tokens === undefined) continue;
    const t = Date.parse(o.created_at);
    if (!Number.isFinite(t)) continue;
    const parts = [count(o.input_tokens), count(o.cache_read_tokens), count(o.output_tokens)];
    if (parts.some(Number.isNaN)) continue;
    const [fresh, cacheRead, output] = parts;
    const input = fresh + cacheRead;
    out.push({ agent: "antigravity", t, model: typeof o.model === "string" ? o.model : "(unknown)", project, input, output, cacheRead, total: input + output });
  }
  return out;
}

export function uriToPath(uri) {
  if (typeof uri !== "string" || !uri.startsWith("file://")) return null;
  try { return decodeURIComponent(new URL(uri).pathname); } catch { return null; }
}

export function projectName(cwd, home) {
  if (typeof cwd !== "string" || cwd === "") return "(none)";
  const clean = cwd.replace(/[\\/]+$/, "");
  if (home && clean === home.replace(/[\\/]+$/, "")) return "~";
  return path.basename(clean) || "(none)";
}

const midnight = (now, daysAgo) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysAgo).getTime();
};

const dayKey = (t) => {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

function top(map) {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP);
}

export function summarize(records, now, home = "") {
  const from = { today: midnight(now, 0), d7: midnight(now, 6), d30: midnight(now, 29), daily: midnight(now, DAILY_DAYS - 1) };
  const s = { today: 0, d7: 0, d30: 0, parts30: { input: 0, output: 0, cacheRead: 0 } };
  const projects = new Map();
  const models = new Map();
  const daily = new Map();
  for (let i = DAILY_DAYS - 1; i >= 0; i--) daily.set(dayKey(midnight(now, i)), 0);
  for (const r of records) {
    if (r.t > now || r.t < from.d30) continue;
    s.d30 += r.total;
    s.parts30.input += r.input;
    s.parts30.output += r.output;
    s.parts30.cacheRead += r.cacheRead;
    const name = projectName(r.project, home);
    projects.set(name, (projects.get(name) ?? 0) + r.total);
    models.set(r.model, (models.get(r.model) ?? 0) + r.total);
    if (r.t >= from.d7) s.d7 += r.total;
    if (r.t >= from.today) s.today += r.total;
    if (r.t >= from.daily) {
      const k = dayKey(r.t);
      daily.set(k, (daily.get(k) ?? 0) + r.total);
    }
  }
  return { ...s, projects30: top(projects), models30: top(models), daily: [...daily].map(([day, total]) => ({ day, total })) };
}

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function dirs(p) {
  try {
    return (await fs.readdir(p, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => path.join(p, e.name));
  } catch { return []; }
}

async function readJson(p) {
  try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return null; }
}

async function kimiRecords(home, errors) {
  const root = path.join(home, ".kimi-code", "sessions");
  const out = [];
  for (const group of await dirs(root)) {
    for (const session of await dirs(group)) {
      const cwd = (await readJson(path.join(session, "state.json")))?.cwd ?? null;
      for (const agent of await dirs(path.join(session, "agents"))) {
        const wire = path.join(agent, "wire.jsonl");
        try {
          out.push(...parseKimiWire(await fs.readFile(wire, "utf8"), typeof cwd === "string" ? cwd : null));
        } catch (e) {
          if (e?.code !== "ENOENT") errors.push("kimi: a session file could not be read");
        }
      }
    }
  }
  return { found: await exists(root), records: out };
}

async function grokRecords(home, errors) {
  const root = path.join(home, ".grok", "agent-host", "sessions");
  const out = [];
  for (const session of await dirs(root)) {
    const usage = await readJson(path.join(session, "usage.json"));
    if (!usage) {
      if (await exists(path.join(session, "usage.json"))) errors.push("grok: a usage file could not be read");
      continue;
    }
    const cwd = (await readJson(path.join(session, "meta.json")))?.workspacePaths?.[0];
    out.push(...parseGrokUsage(usage, typeof cwd === "string" ? cwd : null));
  }
  return { found: await exists(root), records: out };
}

// conversation id -> its first workspace folder; empty when node:sqlite or the database is missing.
async function antigravityProjects(root) {
  const projects = new Map();
  const file = path.join(root, "conversation_summaries.db");
  if (!(await exists(file))) return projects;
  let db;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(file, { readOnly: true });
    for (const r of db.prepare("SELECT conversation_id, workspace_uris FROM conversation_summaries").all()) {
      let uris;
      try { uris = JSON.parse(r.workspace_uris); } catch { continue; }
      const p = Array.isArray(uris) ? uriToPath(uris[0]) : null;
      if (p) projects.set(r.conversation_id, p);
    }
  } catch {
    // Older Node or an unreadable database: usage is still counted, without projects.
  } finally {
    try { db?.close(); } catch {}
  }
  return projects;
}

async function antigravityRecords(home, errors) {
  const root = path.join(home, ".gemini", "antigravity-cli");
  const projects = await antigravityProjects(root);
  const out = [];
  for (const conv of await dirs(path.join(root, "brain"))) {
    const file = path.join(conv, ".system_generated", "logs", "transcript_full.jsonl");
    try {
      out.push(...parseAntigravityTranscript(await fs.readFile(file, "utf8"), projects.get(path.basename(conv)) ?? null));
    } catch (e) {
      if (e?.code !== "ENOENT") errors.push("antigravity: a transcript could not be read");
    }
  }
  return { found: await exists(path.join(root, "brain")), records: out };
}

export async function collect({ home = os.homedir(), now = Date.now() } = {}) {
  const errors = [];
  const [kimi, grok, antigravity] = await Promise.all([kimiRecords(home, errors), grokRecords(home, errors), antigravityRecords(home, errors)]);
  const agent = (x) => ({ found: x.found, ...summarize(x.records, now, home) });
  return { v: 1, at: now, agents: { grok: agent(grok), kimi: agent(kimi), antigravity: agent(antigravity) }, errors: [...new Set(errors)] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  collect().then(
    (r) => process.stdout.write(JSON.stringify(r) + "\n"),
    (e) => { process.stderr.write(`agent-tokens: ${e?.message ?? e}\n`); process.exit(1); },
  );
}
