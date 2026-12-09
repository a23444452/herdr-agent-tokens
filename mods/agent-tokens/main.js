// Grok, Kimi and Antigravity token usage: today, 7 and 30 days, from their local session files.
// props: {role: "side"} for a small block (two lines, click for the dialog); without it, the dialog.
// collect.mjs (Node 18+) does the reading; its result is shared as "agent-tokens.snapshot" so every
// copy shows the latest one.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, appHome, run, theme, props, settings, shared, setShared, closeOverlay, checking } from "herdr";

const SNAPSHOT = "agent-tokens.snapshot";
const EVERY_MS = 5 * 60_000;
const TIMEOUT_MS = 60_000;
// `short` is the side block's label, where width is tight.
const AGENTS = [
  { id: "grok", label: "Grok", short: "Grok" },
  { id: "kimi", label: "Kimi", short: "Kimi" },
  { id: "antigravity", label: "Antigravity", short: "Agy" },
];
const MONO = () => settings()?.font_family ?? "JetBrains Mono";

function fmt(n) {
  if (!Number.isFinite(n)) return "–";
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)}M`;
  return `${(n / 1e9).toFixed(2)}B`;
}

function snapshot() {
  const s = shared(SNAPSHOT);
  return s && typeof s === "object" && s.agents ? s : null;
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

export default class AgentTokens extends View {
  init(_props, cx) {
    this.busy = false;
    this.error = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      if (props()?.role !== "side") { await this.collect(cx); return; }
      for (;;) {
        const s = snapshot();
        if (!s || Date.now() - s.at >= EVERY_MS) await this.collect(cx);
        await cx.sleep(EVERY_MS);
      }
    });
  }

  async collect(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    try {
      const r = await exec("node", [`${appHome()}/mods/agent-tokens/collect.mjs`], { timeout: TIMEOUT_MS });
      if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").at(-1) || `node exited ${r.code}`);
      const doc = JSON.parse(r.stdout);
      if (!doc?.agents) throw new Error("unexpected collector output");
      setShared(SNAPSHOT, doc);
      this.error = null;
    } catch (e) {
      this.error = String(e?.message ?? e).includes("not found") ? "node not found (Node 18+ needed)" : String(e?.message ?? e);
    }
    this.busy = false;
    cx.notify();
  }

  // The small block: one line per agent, click opens the dialog.
  renderSide(t) {
    const s = snapshot();
    const mono = MONO();
    const line = (a) => {
      const x = s?.agents?.[a.id];
      const cell = (label, n) => h_flex().gap(4).items_center().flex_none()
        .child(div().text_size(11).text_color(t.dim).child(label))
        .child(div().w(46).font_family(mono).text_size(11).text_color(t.foreground).child(fmt(n)));
      return h_flex().id(`tok-${a.id}`).gap(10).items_center()
        .child(div().w(34).flex_none().text_size(11.5).text_color(t.muted).child(a.short))
        .when(!x?.found, (el) => el.child(div().text_size(11).text_color(t.dim).child(s ? "no sessions" : "…")))
        .when(Boolean(x?.found), (el) => el.child(cell("today", x.today)).child(cell("7d", x.d7)).child(cell("30d", x.d30)));
    };
    return v_flex().id("tokens-side").size_full().px(16).justify_center().gap(3).cursor_pointer()
      .hover((st) => st.bg(t.hover)).on_click(() => run("mod.open", { name: "agent-tokens" }))
      .when(Boolean(this.error) && !s, (el) => el.child(div().text_size(11.5).text_color(t.dim).truncate().child(this.error)))
      .children(this.error && !s ? [] : AGENTS.map(line));
  }

  bars(t, daily) {
    const max = Math.max(1, ...daily.map((d) => d.total));
    return h_flex().h(56).gap(3).items_end()
      .children(daily.map((d) => v_flex().flex_1().items_center().gap(2).tooltip(`${d.day}  ${fmt(d.total)}`)
        .child(div().w_full().rounded(2).bg(d.total ? t.working : t.hover).h(Math.max(2, Math.round((d.total / max) * 44))))
        .child(div().text_size(9).text_color(t.dim).child(d.day.slice(8)))));
  }

  list(t, title, rows) {
    return v_flex().flex_1().min_w(0).gap(2)
      .child(div().text_size(11).text_color(t.dim).child(title))
      .when(rows.length === 0, (el) => el.child(div().text_size(12).text_color(t.dim).child("–")))
      .children(rows.map(([name, n], i) => h_flex().id(`${title}-${i}`).gap(8).text_size(12)
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(name))
        .child(div().flex_none().font_family(MONO()).child(fmt(n)))));
  }

  section(t, a, x) {
    const stat = (label, n) => v_flex().gap(1)
      .child(div().text_size(11).text_color(t.dim).child(label))
      .child(div().text_size(18).font_semibold().font_family(MONO()).child(fmt(n)));
    const head = h_flex().items_center().gap(8).child(div().text_size(14).font_semibold().child(a.label));
    if (!x?.found) return v_flex().gap(6).p(12).rounded(8).border(1).border_color(t.border)
      .child(head).child(div().text_size(12).text_color(t.dim).child(`No ${a.label} sessions found on this computer.`));
    const p = x.parts30;
    return v_flex().gap(10).p(12).rounded(8).border(1).border_color(t.border)
      .child(head)
      .child(h_flex().gap(28).child(stat("today", x.today)).child(stat("7 days", x.d7)).child(stat("30 days", x.d30)))
      .child(div().text_size(11.5).text_color(t.muted)
        .child(`30 days: input ${fmt(p.input)} (cache read ${fmt(p.cacheRead)}) · output ${fmt(p.output)}`))
      .child(this.bars(t, x.daily))
      .child(h_flex().gap(20).items_start()
        .child(this.list(t, "Projects, 30 days", x.projects30))
        .child(this.list(t, "Models, 30 days", x.models30)));
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    if (p.role === "side") return this.renderSide(t);
    const s = snapshot();
    const overlay = p.overlay;
    const status = this.busy ? "Updating…" : this.error ? this.error : s ? `Updated ${ago(s.at)}` : "";
    return v_flex().id("root").size_full().bg(t.surface).p(14).gap(12).text_size(13).text_color(t.foreground).overflow_y_scrollbar()
      .child(h_flex().justify_between().items_center()
        .child(div().font_semibold().child("Agent tokens"))
        .child(h_flex().gap(8).items_center()
          .child(div().text_size(11.5).text_color(t.dim).child(status))
          .child(div().id("refresh").px(8).py(2).rounded(4).border(1).border_color(t.border).text_size(12)
            .hover((st) => st.bg(t.hover)).on_click((_e, cx) => cx.spawn(async (cx) => this.collect(cx))).child("Refresh"))
          .when(overlay != null, (el) => el.child(div().id("close").px(8).py(2).rounded(4).border(1).border_color(t.border).text_size(12)
            .hover((st) => st.bg(t.hover)).on_click(() => closeOverlay(overlay)).child("Close")))))
      .children(AGENTS.map((a) => this.section(t, a, s?.agents?.[a.id])))
      .child(div().text_size(11).text_color(t.dim)
        .child("From local session files: Grok ~/.grok/agent-host/sessions, Kimi ~/.kimi-code/sessions, Antigravity ~/.gemini/antigravity-cli/brain. Tokens only: no plan limits or prices are stored locally."));
  }
}
