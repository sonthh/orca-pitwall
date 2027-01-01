// Pure rendering: snapshot + UI state + clock -> HTML strings, one per section. No DOM access,
// so it runs in Node tests. Every value from the snapshot goes through esc().
import { fmtClock, fmtDuration, fmtTokens, fmtUntil, fmtUsd, modelLabel, pct } from '../shared/format'
import { isClaudeSessionUrl } from '../shared/links'
import { EN, resolveLocale, strings, type Strings } from '../shared/i18n'
import { VERSION } from '../shared/version'
import type { AgentView, BackgroundView, GateEntry, LogEntry, Snapshot, SubagentView, ToolFamily, TurnView } from '../shared/types'

export interface UiState {
  family: ToolFamily | null
  /** Open/closed overrides: `car:<key>` for idle agents, `sub:<key>` for all subagents, `bg:<key>` for all background work, `sec:<name>` for sections. */
  expanded: Record<string, boolean>
  menu: boolean
  /** Show only this agent (its card, tool calls and activity). Asks from other agents still show. */
  only: string | null
}

/** Where Pitwall lives; opened in the browser only on a click. */
export const REPO_URL = 'https://github.com/sonthh/orca-pitwall'

export const INITIAL_UI: UiState = { family: null, expanded: {}, menu: false, only: null }

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
}

function stateLabel(state: string, t: Strings): string {
  return ({ working: t.working, blocked: t.needsYou, waiting: t.waiting, done: t.idle, unknown: '' } as Record<string, string>)[state] ?? state
}
const SECTION_DEFAULT: Record<string, boolean> = { idle: true, remote: true, calls: false, log: false }

function since(at: number, now: number): string {
  return `<span data-since="${at}">${esc(fmtDuration(now - at))}</span>`
}

function ago(at: number, now: number): string {
  return `<span data-ago="${at}">${esc(fmtDuration(now - at))}</span>`
}

function until(at: number, now: number): string {
  return `<span data-until="${at}">${esc(fmtUntil(at - now))}</span>`
}

function isLive(a: AgentView): boolean {
  return a.state === 'working' || a.state === 'blocked'
}

function goButton(s: Snapshot, key: string, label: string, t: Strings, cls = 'go'): string {
  const a = s.agents.find((x) => x.key === key)
  return a?.canFocus ? `<button class="${cls}" data-action="focus" data-key="${esc(key)}" title="${esc(t.goTip)}">${esc(label)}</button>` : ''
}

function nameOf(s: Snapshot, key: string, t: Strings): string {
  const a = s.agents.find((x) => x.key === key) ?? s.remote.find((x) => x.key === key)
  return a ? a.title || a.workspaceName : t.anAgent
}

export function sectionOpen(ui: UiState, name: string): boolean {
  return ui.expanded['sec:' + name] ?? SECTION_DEFAULT[name] ?? true
}

/** The agents the panel shows: one when the person picked it and it still exists, else all. */
export function visibleAgents(s: Snapshot, ui: UiState): AgentView[] {
  if (ui.only && s.agents.some((a) => a.key === ui.only)) return s.agents.filter((a) => a.key === ui.only)
  return s.agents
}

/** Keys whose tool calls and activity show: the shown agents, and the Remote Control sessions unless one agent is picked. */
function shownKeys(s: Snapshot, ui: UiState): Set<string> {
  const keys = new Set(visibleAgents(s, ui).map((a) => a.key))
  if (!onlyOne(s, ui)) for (const r of s.remote) keys.add(r.key)
  return keys
}

function onlyOne(s: Snapshot, ui: UiState): boolean {
  return !!ui.only && s.agents.some((a) => a.key === ui.only)
}

function ctxPct(a: AgentView): number | null {
  return a.ctxWindow ? pct(a.ctxTokens, a.ctxWindow) : null
}

function ctxTone(p: number): string {
  return p >= 90 ? 'bad' : p >= 75 ? 'warn' : ''
}

export function renderHeader(s: Snapshot, ui: UiState, t: Strings = EN): string {
  const scope = s.scope
  const count = (st: string) => s.agents.filter((a) => a.state === st).length
  const parts = [
    count('blocked') ? `<span class="sum warn">${esc(t.needYouCount(count('blocked')))}</span>` : '',
    count('working') ? `<span class="sum run">${esc(t.workingCount(count('working')))}</span>` : '',
    s.agents.length - count('blocked') - count('working') ? `<span class="sum">${esc(t.idleCount(s.agents.length - count('blocked') - count('working')))}</span>` : '',
    s.agents.some((a) => a.unseen) ? `<span class="sum new" title="${esc(t.newTip)}">${esc(t.newCount(s.agents.filter((a) => a.unseen).length))}</span>` : ''
  ].filter(Boolean)
  // A transcript still being read would make the total a partial sum.
  const total = s.agents.some((a) => a.loading) ? 0 : s.agents.reduce((n, a) => n + (a.costUsd ?? 0), 0)
  const only = ui.only ? s.agents.find((a) => a.key === ui.only) : null
  return `<header class="top">
  <span class="title">Pitwall</span>${s.demo ? `<span class="badge">${esc(t.demoBadge)}</span>` : ''}
  <div class="seg" role="group" aria-label="${esc(t.scopeGroup)}">
    <button data-action="scope" data-scope="focused" class="${scope === 'focused' ? 'on' : ''}" title="${esc(t.scopeThisTip)}">${esc(t.scopeThis)}</button>
    <button data-action="scope" data-scope="all" class="${scope === 'all' ? 'on' : ''}" title="${esc(t.scopeAllTip)}">${esc(t.scopeAll)}</button>
  </div>
  <button class="icon" data-action="menu" aria-label="${esc(t.more)}" title="${esc(t.more)}">⋯</button>
  ${
    ui.menu
      ? `<div class="menu" role="menu">
    <button role="menuitem" data-action="demo">${esc(s.demo ? t.leaveDemo : t.demoMode)}</button>
    <button role="menuitem" data-action="reset">${esc(t.clearCalls)}</button>
    <div class="menu-sep" role="separator"></div>
    <button role="menuitem" data-action="github" title="${REPO_URL}">${esc(t.starMenu)}</button>
  </div>`
      : ''
  }
</header>
${
  only
    ? `<div class="only-bar"><span class="ell">${t.onlyAgent(esc(only.title || only.workspaceName))}</span><button class="chip-btn" data-action="only" data-key="" title="${esc(t.showAllAgentsTip)}">${esc(t.showAllAgents)}</button></div>`
    : parts.length
      ? `<div class="summary">${parts.join('')}${s.showCost && total > 0 ? `<span class="sum right" title="${esc(t.totalCostTip)}">${esc(fmtUsd(total))}</span>` : ''}</div>`
      : ''
}`
}

/** Context share at which a working agent gets a heads-up to compact. */
const CTX_ALERT = 90

export function renderAlerts(s: Snapshot, now: number, t: Strings = EN): string {
  const asking = s.gate.filter((g) => g.state === 'asking')
  const blockedAgents = s.agents.filter((a) => a.state === 'blocked' && !asking.some((g) => g.agentKey === a.key))
  // A working agent close to its window is about to compact and lose detail: say so while there is time.
  const full = s.agents.filter((a) => a.state === 'working' && (ctxPct(a) ?? 0) >= CTX_ALERT)
  if (!asking.length && !blockedAgents.length && !full.length) return ''
  const rows = [
    ...asking.map(
      (g) =>
        `<div class="alert"><div class="row"><span class="badge-warn">${esc(t.needsYou)}</span><span class="ell">${t.wants(esc(nameOf(s, g.agentKey, t)), `<code>${esc(g.tool)}</code>`)}</span><span class="right sub-t">${since(g.at, now)}</span></div>${g.summary ? `<div class="what" title="${esc(g.summary)}">${esc(g.summary)}</div>` : ''}<div class="alert-foot"><span class="hint">${esc(s.agents.find((a) => a.key === g.agentKey)?.inChat ? t.answerInChat : t.answerInTerminal)}</span>${goButton(s, g.agentKey, t.goToTerminal, t)}</div></div>`
    ),
    ...blockedAgents.map(
      (a) =>
        `<div class="alert"><div class="row"><span class="badge-warn">${esc(t.needsYou)}</span><span class="ell">${t.waitsForYou(esc(a.title || a.workspaceName))}</span><span class="right sub-t">${since(a.stateSince, now)}</span></div><div class="alert-foot"><span class="hint">${esc(a.inChat ? t.answerInChat : t.answerInTerminal)}</span>${goButton(s, a.key, t.goToTerminal, t)}</div></div>`
    ),
    ...full.map(
      (a) =>
        `<div class="alert soft"><div class="row"><span class="pill ${ctxTone(ctxPct(a)!)}">${esc(t.contextPct(Math.round(ctxPct(a)!)))}</span><span class="ell">${t.willCompact(esc(a.title || a.workspaceName))}</span></div><div class="alert-foot"><span class="hint">${t.compactHint}</span>${goButton(s, a.key, t.go, t, 'go soft')}</div></div>`
    )
  ]
  return `<section class="alerts" aria-live="polite">${rows.join('')}</section>`
}

function ctxBlock(a: AgentView, t: Strings): string {
  const p = ctxPct(a)
  if (p === null) return ''
  const tone = ctxTone(p)
  const of =
    a.ctxBasis === 'compact'
      ? t.ofCompactWindow(fmtTokens(a.ctxWindow), fmtTokens(a.ctxModelWindow))
      : a.ctxBasis === 'setting'
        ? t.ofSetting(fmtTokens(a.ctxWindow), a.ctxModelWindow && a.ctxModelWindow !== a.ctxWindow ? fmtTokens(a.ctxModelWindow) : null)
        : a.ctxBasis === 'agent'
          ? t.ofReportedWindow(fmtTokens(a.ctxWindow))
          : t.ofModelWindow(fmtTokens(a.ctxWindow))
  const tip = [t.ctxTip(fmtTokens(a.ctxTokens), of), a.compactions ? t.compacted(a.compactions) : '', a.cacheHitPct !== null ? t.fromCache(Math.round(a.cacheHitPct)) : ''].filter(Boolean).join(', ')
  return `<div class="ctx" title="${esc(tip)}">
  <div class="ctx-line"><span class="sub-t">${esc(t.context)}</span><span class="ctx-num ${tone}">${Math.round(p)}%</span><span class="muted ell">${esc(fmtTokens(a.ctxTokens))} / ${esc(fmtTokens(a.ctxWindow!))}${a.compactions ? ` · ${esc(t.compacted(a.compactions))}` : ''}</span></div>
  <div class="meter${tone ? ' ' + tone : ''}"><i style="width:${Math.min(100, p).toFixed(1)}%"></i></div>
</div>`
}

function turnBlock(turn: TurnView | null, last: boolean, showCost: boolean, now: number, t: Strings, a?: AgentView, ui?: UiState): string {
  if (!turn) return ''
  const bits = [
    esc(t.tools(turn.tools)),
    turn.edits ? esc(t.edits(turn.edits)) : '',
    turn.agents
      ? a && ui && !ui.expanded['sub:' + a.key] && !a.subagents.some((x) => x.status === 'running')
        ? `<button class="link inline" data-action="expand" data-key-x="sub:${esc(a.key)}" title="${esc(t.listThem)}">${esc(t.subagentsCount(turn.agents))}</button>`
        : esc(t.subagentsCount(turn.agents))
      : '',
    turn.errors ? `<span class="bad-t">${esc(t.errors(turn.errors))}</span>` : '',
    showCost && turn.costUsd !== null && turn.costUsd >= 0.005 ? esc(fmtUsd(turn.costUsd)) : ''
  ].filter(Boolean)
  const when = turn.endedAt ? esc(fmtDuration(turn.endedAt - turn.startedAt)) : since(turn.startedAt, now)
  return `<div class="block">
  ${turn.prompt ? `<div class="prompt" title="${esc(turn.prompt)}">${esc(turn.prompt)}</div>` : ''}
  <div class="sub-t small">${esc(last ? t.lastTurn : t.thisTurn)} ${when} · ${bits.join(' · ')}</div>
</div>`
}

function subagentBlock(a: AgentView, ui: UiState, now: number, t: Strings): string {
  const subs = a.subagents
  if (!subs.length) return ''
  const all = !!ui.expanded['sub:' + a.key]
  const running = subs.filter((x) => x.status === 'running')
  // Finished subagents are a count in the turn line; the list shows while some run, or on request.
  if (!running.length && !all) return ''
  const recent = subs.filter((x) => x.status !== 'running' && now - (x.endedAt ?? now) < 30 * 60 * 1000)
  const shown = all ? subs : [...running, ...recent.slice(-Math.max(0, 3 - running.length))]
  const less = all && !running.length ? `<button class="link" data-action="expand" data-key-x="sub:${esc(a.key)}">${esc(t.hide)}</button>` : ''
  const total = Math.max(a.subagentTotal, subs.length)
  const rows = shown
    .map((x: SubagentView) => {
      const info = [`${x.type}: ${x.task}`, t.subTip(modelLabel(x.model), x.steps, fmtTokens(x.ctxTokens)), x.lastTools.length ? t.lastTools(x.lastTools.join(', ')) : ''].filter(Boolean).join('\n')
      const time = x.status === 'running' ? since(x.startedAt, now) : esc(fmtDuration((x.endedAt ?? now) - x.startedAt))
      const mark = x.status === 'running' ? '<span class="dot run"></span>' : x.status === 'error' ? '<span class="mark bad-t">✗</span>' : '<span class="mark ok-t">✓</span>'
      return `<div class="item" title="${esc(info)}">${mark}<span class="ell"><b class="w5">${esc(x.type)}</b> <span class="sub-t">${esc(x.task)}</span></span><span class="muted">${time}</span></div>`
    })
    .join('')
  const more =
    subs.length > shown.length
      ? `<button class="link" data-action="expand" data-key-x="sub:${esc(a.key)}">${esc(t.showAll(subs.length))}</button>`
      : all && subs.length > 3
        ? `<button class="link" data-action="expand" data-key-x="sub:${esc(a.key)}">${esc(t.showFewer)}</button>`
        : ''
  return `<div class="block"><div class="block-title">${esc(t.subagents)} <span class="muted">${running.length ? `${esc(t.runningCount(running.length))} · ` : ''}${esc(t.thisSession(total))}</span></div>${rows}${less || more}</div>`
}

const BG_MARK: Record<BackgroundView['kind'], string> = {
  shell: '<span class="dot run"></span>',
  monitor: '<span class="mark">◉</span>',
  cron: '<span class="mark">↻</span>',
  wakeup: '<span class="mark">◷</span>'
}
const BG_WORD: Record<BackgroundView['kind'], string> = { shell: 'shell', monitor: 'monitor', cron: 'cron', wakeup: 'wakeup' }

function isRunning(x: BackgroundView): boolean {
  return x.kind === 'shell' || x.kind === 'monitor'
}

/** Right-hand side of a background row: how long it has run, or when it runs next. */
function bgWhen(x: BackgroundView, now: number, t: Strings): string {
  if (isRunning(x)) return x.startedAt !== null ? since(x.startedAt, now) : ''
  if (x.overdue) return `<span class="warn-t">${esc(t.due)}</span>`
  if (x.dueAt === null) return ''
  if (x.dueAt <= now) return esc(t.now)
  // The clock time it runs at; today's also say how long until then.
  const clock = esc(fmtClock(x.dueAt, now, t.monthDay))
  return isToday(x.dueAt, now) ? `${clock} · ${t.inTime(until(x.dueAt, now))}` : clock
}

function isToday(at: number, now: number): boolean {
  return new Date(at).toDateString() === new Date(now).toDateString()
}

/** Plain-text detail for a background row's tooltip. */
export function bgTip(x: BackgroundView, now: number, t: Strings = EN): string {
  const clock = (at: number) => fmtClock(at, now, t.monthDay)
  const lines = [`${BG_WORD[x.kind]}: ${x.label}`]
  if (x.kind === 'shell') lines.push(x.startedAt !== null ? t.runningSince(clock(x.startedAt)) : t.running)
  if (x.kind === 'monitor') lines.push(t.watching(x.startedAt !== null ? clock(x.startedAt) : null, x.endsAt !== null ? clock(x.endsAt) : null))
  if (x.kind === 'cron' || x.kind === 'wakeup') {
    const sched = x.kind === 'wakeup' ? t.loopWakeup : x.recurring ? x.schedule ?? t.recurring : t.once(x.schedule)
    const next = x.overdue ? t.dueNow : x.dueAt !== null ? (x.recurring ? t.nextAt(clock(x.dueAt)) : t.at(clock(x.dueAt))) : ''
    lines.push([sched, next].filter(Boolean).join(' · '))
    if (x.kind === 'cron' && x.recurring && x.endsAt !== null) lines.push(t.expires(clock(x.endsAt)))
  }
  if (x.detail) lines.push(x.detail)
  return lines.join('\n')
}

const BG_SHOWN = 4

function backgroundBlock(a: AgentView, ui: UiState, now: number, t: Strings): string {
  const list = a.background
  if (!list.length) return ''
  const all = !!ui.expanded['bg:' + a.key]
  const { running, scheduled } = a.backgroundCount
  const unsent = running + scheduled - list.length
  const head = [running ? t.runningCount(running) : '', scheduled ? t.scheduledCount(scheduled) : ''].filter(Boolean).map(esc).join(' · ')
  const shown = all ? list : list.slice(0, BG_SHOWN)
  const more =
    list.length > BG_SHOWN
      ? `<button class="link" data-action="expand" data-key-x="bg:${esc(a.key)}">${esc(all ? t.showFewer : t.showAll(a.backgroundCount.running + a.backgroundCount.scheduled))}</button>`
      : ''
  const rows = shown
    .map((x) => `<div class="item bg-row" title="${esc(bgTip(x, now, t))}">${BG_MARK[x.kind]}<span class="ell"><b class="w5">${BG_WORD[x.kind]}</b> <span class="sub-t">${esc(x.label)}</span></span><span class="muted">${bgWhen(x, now, t)}</span></div>`)
    .join('')
  const rest = all && unsent > 0 ? `<div class="muted small">${esc(t.moreNotListed(unsent))}</div>` : ''
  return `<div class="block"><div class="block-title">${esc(t.background)} <span class="muted">${head}</span></div>${rows}${rest}${more}</div>`
}

/** One pill on an idle row: when the next schedule runs, else how many run in the background. */
function bgPill(a: AgentView, now: number, t: Strings): string {
  const list = a.background
  if (!list.length) return ''
  const tip = list.map((x) => bgTip(x, now, t).split('\n').slice(0, 2).join(' · ')).join('\n')
  const next = list.find((x) => !isRunning(x) && (x.overdue || x.dueAt !== null))
  const running = a.backgroundCount.running
  const text = next ? `◷ ${next.overdue ? esc(t.due) : next.dueAt! <= now ? esc(t.now) : until(next.dueAt!, now)}` : running ? `▶ ${running}` : `◷ ${list.length}`
  return `<span class="pill${next?.overdue ? ' warn' : ''}" title="${esc(tip)}">${text}</span>`
}

function stateWord(state: GateEntry['state'], t: Strings): string {
  return { running: t.callRunning, asking: t.callAsking, ok: t.callOk, error: t.callError, denied: t.callDenied }[state]
}
const STATE_ICON: Record<GateEntry['state'], string> = { running: '•', asking: '?', ok: '✓', error: '✗', denied: '⊘' }

/** File calls lead with the file name, so a narrow panel cuts the folder, not the name. */
function callText(e: GateEntry): string {
  const m = e.family === 'file' ? /^(.*\/)([^/\s]+)$/.exec(e.summary) : null
  return m ? `${esc(m[2])} <span class="muted">${esc(m[1].replace(/\/$/, ''))}</span>` : esc(e.summary)
}

function callRow(e: GateEntry, now: number, who: string | null, t: Strings): string {
  const tip = `${e.tool}${e.summary ? ': ' + e.summary : ''} (${stateWord(e.state, t)}${e.sub ? ', ' + t.bySubagent : ''}${who ? ', ' + who : ''})`
  return `<div class="call s-${e.state}" title="${esc(tip)}"><span class="ico">${STATE_ICON[e.state]}</span><code>${esc(e.tool)}</code><span class="sub-t ell">${callText(e)}</span><span class="muted">${ago(e.at, now)}</span></div>`
}

function recentCalls(a: AgentView, s: Snapshot, now: number, t: Strings): string {
  const mine = s.gate.filter((g) => g.agentKey === a.key).slice(-4).reverse()
  if (!mine.length) return ''
  return `<div class="block"><div class="block-title">${esc(t.recentCalls)}</div>${mine.map((e) => callRow(e, now, null, t)).join('')}</div>`
}

function stateBadge(a: AgentView, now: number, t: Strings): string {
  const label = a.remote && a.state === 'unknown' ? t.unknown : stateLabel(a.state, t)
  return `<span class="state ${esc(a.state)}">${esc(label)} ${since(a.stateSince, now)}</span>`
}

/** A working agent whose transcript has gone still: what tells "busy" from "maybe stuck". */
function quietPill(a: AgentView, now: number, t: Strings): string {
  if (!a.quietSince || a.state !== 'working') return ''
  return `<span class="pill warn quiet" title="${esc(t.quietTip)}">${t.quiet(`<span data-quiet="${a.quietSince}">${esc(fmtUntil(now - a.quietSince))}</span>`)}</span>`
}

function onlyButton(a: AgentView, ui: UiState, t: Strings): string {
  if (ui.only === a.key || a.remote) return ''
  return `<button class="icon small-icon" data-action="only" data-key="${esc(a.key)}" title="${esc(t.showOnlyThis)}" aria-label="${esc(t.showOnlyThis)}">◎</button>`
}

function agentCard(a: AgentView, s: Snapshot, ui: UiState, now: number, collapsible: boolean, t: Strings): string {
  const name = a.title || a.workspaceName
  const second = a.remote ? a.remote.project : s.scope === 'all' ? a.workspaceName : a.branch
  const meta = [a.model ? modelLabel(a.model) : a.agentKind, a.effort ?? '', s.showCost && a.costUsd !== null ? fmtUsd(a.costUsd) : ''].filter(Boolean)
  const head = `<div class="card-head${collapsible ? ' clickable' : ''}"${collapsible ? ` data-action="expand" data-key-x="car:${esc(a.key)}" title="${esc(t.collapse)}" tabindex="0" role="button"` : ''}>
    <div class="name clamp" title="${esc(name)}">${collapsible ? '<span class="chev">▾</span>' : ''}${esc(name)}</div>
    <div class="row sub-t small">${stateBadge(a, now, t)}${quietPill(a, now, t)}<span class="ell">${[second && second !== name ? second : '', ...meta].filter(Boolean).map(esc).join(' · ')}</span></div>
  </div>`
  const unknown = a.formatUnknown ? `<div class="block small bad-t">${esc(t.unknownFormat)}</div>` : a.undecodable ? `<div class="block small bad-t">${esc(t.undecodable)}</div>` : ''
  // Without a transcript: still being read, expected but not here yet, or from an agent Pitwall cannot read.
  const waiting = a.loading ? t.readingTranscript : a.undecodable ? '' : a.noSession ? t.chatOnly : (a.hasAdapter ?? a.agentKind === 'claude') ? t.waitingForTranscript : t.orcaOnly
  const body =
    unknown +
    (a.source === 'transcript'
      ? [ctxBlock(a, t), turnBlock(a.turn, false, s.showCost, now, t, a, ui) || turnBlock(a.lastTurn, true, s.showCost, now, t, a, ui), subagentBlock(a, ui, now, t), backgroundBlock(a, ui, now, t), recentCalls(a, s, now, t)].join('')
      : `${waiting ? `<div class="block sub-t small">${esc(waiting)}</div>` : ''}${recentCalls(a, s, now, t)}`) +
    (a.remote ? remoteFoot(a, now, t) : '')
  return `<article class="agent card ${esc(a.state)}"><div class="card-tools">${a.canFocus ? `<button class="icon small-icon" data-action="focus" data-key="${esc(a.key)}" title="${esc(t.goToItsTerminal)}" aria-label="${esc(t.goToItsTerminal)}">↗</button>` : ''}${onlyButton(a, ui, t)}${collapsible ? `<button class="icon small-icon" data-action="expand" data-key-x="car:${esc(a.key)}" title="${esc(t.closeDetails)}" aria-label="${esc(t.closeDetails)}">×</button>` : ''}</div>${head}${body}</article>`
}

/** The way out of a Remote Control card: where it runs, when it was last active, and its page on claude.ai. */
function remoteFoot(a: AgentView, now: number, t: Strings): string {
  const r = a.remote!
  return `<div class="block rc-foot"><span class="sub-t small ell" title="${esc(r.cwd)}">${t.lastActive(ago(r.updatedAt, now))}</span>${openButton(a, t.openOnClaude, 'go soft', t)}</div>`
}

/** Opens the session's claude.ai page; only for a URL that passes the check. */
function openButton(a: AgentView, label: string, cls: string, t: Strings): string {
  if (!a.remote || !isClaudeSessionUrl(a.remote.url)) return ''
  return `<button class="${cls}" data-action="open-remote" data-key="${esc(a.key)}" title="${esc(t.openOnClaudeTip)}">${esc(label)}</button>`
}

/** One Remote Control session, two lines: name and project, then its state and latest prompt. */
function remoteRow(a: AgentView, s: Snapshot, now: number, t: Strings): string {
  const r = a.remote!
  const p = ctxPct(a)
  const prompt = a.turn?.prompt || a.lastTurn?.prompt || ''
  const word = a.state === 'working' ? t.working : a.state === 'done' ? t.idle : t.unknown
  const detail = a.loading ? t.readingTranscript : prompt
  const meta = [
    p !== null ? `<span class="pill ${ctxTone(p)}" title="${esc(t.ctxPillTip(fmtTokens(a.ctxTokens), fmtTokens(a.ctxWindow)))}">${Math.round(p)}%</span>` : '',
    s.showCost && a.costUsd !== null ? `<span class="muted small" title="${esc(t.sessionCostTip)}">${esc(fmtUsd(a.costUsd))}</span>` : ''
  ].join('')
  return `<article class="agent line rc ${esc(a.state)}" data-action="expand" data-key-x="car:${esc(a.key)}" title="${esc(t.showDetails)}" tabindex="0" role="button" aria-expanded="false">
  <span class="chev">▸</span>
  <span class="rc-top">${a.state === 'working' ? '<span class="dot run"></span>' : ''}<span class="name">${esc(r.name)}</span> <span class="muted">${esc(r.project)}</span></span>
  <span class="muted time" title="${esc(t.lastActivity)}">${ago(r.updatedAt, now)}</span>
  <span class="rc-go">${openButton(a, '↗', 'icon go-icon', t)}</span>
  <span class="rc-sub sub-t small"${prompt ? ` title="${esc(prompt)}"` : ''}><span class="rc-state ${esc(a.state)}">${esc(word)}</span>${detail ? ` · ${esc(detail)}` : ''}</span>
  <span class="rc-meta">${meta}</span>
</article>`
}

/** Claude Code Remote Control sessions running outside Orca on this machine. Hidden while one agent is picked. */
export function renderRemote(s: Snapshot, ui: UiState, now: number, t: Strings = EN): string {
  if (!s.remote.length || onlyOne(s, ui)) return ''
  const working = s.remote.filter((a) => a.state === 'working').length
  const head = sectionHead('remote', t.remoteControl, `${working ? `${esc(t.workingLead(working))} · ` : ''}${s.remote.length}`, ui)
  if (!sectionOpen(ui, 'remote')) return `<section class="sec rc-sec">${head}</section>`
  const rows = s.remote.map((a) => (ui.expanded['car:' + a.key] ? `<div class="inline-card">${agentCard(a, s, ui, now, true, t)}</div>` : remoteRow(a, s, now, t))).join('')
  const note = s.remoteNote ? `<div class="muted small rc-note">${esc(t.remoteEveryFolder)}</div>` : ''
  return `<section class="sec rc-sec">${head}<div class="lines">${note}${rows}</div></section>`
}

function idleRow(a: AgentView, s: Snapshot, ui: UiState, now: number, t: Strings): string {
  const name = a.title || a.workspaceName
  const p = ctxPct(a)
  const tone = p === null ? '' : ctxTone(p)
  const second = s.scope === 'all' ? a.workspaceName : null
  // The whole row opens its details in place (like the section heads); going to the terminal is its own
  // always-visible button, so a click never switches tabs by surprise.
  return `<article class="agent line ${esc(a.state)}" data-action="expand" data-key-x="car:${esc(a.key)}" title="${esc(t.showDetails)}" tabindex="0" role="button" aria-expanded="false">
  <span class="chev">▸</span>${a.unseen ? `<span class="new-dot" title="${esc(t.newTip)}" aria-label="${esc(t.newLabel)}"></span>` : ''}
  <span class="ell"><span class="name">${esc(name)}</span>${second && second !== name ? ` <span class="muted">${esc(second)}</span>` : ''}</span>
  <span class="hover-tools">${onlyButton(a, ui, t)}</span>
  ${bgPill(a, now, t)}
  ${p !== null ? `<span class="pill ${tone}" title="${esc(t.ctxPillTip(fmtTokens(a.ctxTokens), fmtTokens(a.ctxWindow!)))}">${Math.round(p)}%</span>` : ''}
  <span class="muted time">${since(a.stateSince, now)}</span>
  ${a.canFocus ? `<button class="icon go-icon" data-action="focus" data-key="${esc(a.key)}" title="${esc(t.goToItsTerminal)}" aria-label="${esc(t.goToItsTerminal)}">↗</button>` : ''}
</article>`
}

export function renderAgent(a: AgentView, s: Snapshot, ui: UiState, now: number, t: Strings = EN): string {
  if (isLive(a)) return agentCard(a, s, ui, now, false, t)
  if (ui.expanded['car:' + a.key] || ui.only === a.key) return agentCard(a, s, ui, now, ui.only !== a.key, t)
  return idleRow(a, s, ui, now, t)
}

function sectionHead(name: string, title: string, extra: string, ui: UiState): string {
  const open = sectionOpen(ui, name)
  return `<button class="sec-head" data-action="expand" data-key-x="sec:${name}" aria-expanded="${open}"><span class="chev">${open ? '▾' : '▸'}</span><span class="sec-title">${esc(title)}</span><span class="right sub-t small">${extra}</span></button>`
}

export function renderAgents(s: Snapshot, ui: UiState, now: number, t: Strings = EN): string {
  // With Remote Control sessions below, a line is enough; the full welcome is for an empty panel.
  if (!s.agents.length) return s.remote.length ? `<section class="empty slim"><div class="sub-t small">${esc(s.note ? t[s.note] : t.noTerminalAgents)}</div></section>` : renderEmpty(s, t)
  const shown = visibleAgents(s, ui)
  const active = shown.filter((a) => isLive(a) || ui.only === a.key)
  // Just finished and not looked at first, then the most recent: the list answers "what needs a look?".
  const idle = shown.filter((a) => !active.includes(a)).sort((x, y) => Number(y.unseen) - Number(x.unseen) || y.stateSince - x.stateSince)
  const cards = active.map((a) => renderAgent(a, s, ui, now, t)).join('')
  // An opened idle agent stays where it was in the list, so the reader does not lose their place.
  const idleList = idle.length
    ? `<section class="sec">${sectionHead('idle', t.idle, String(idle.length), ui)}${sectionOpen(ui, 'idle') ? `<div class="lines">${idle.map((a) => (ui.expanded['car:' + a.key] ? `<div class="inline-card">${agentCard(a, s, ui, now, true, t)}</div>` : idleRow(a, s, ui, now, t))).join('')}</div>` : ''}</section>`
    : ''
  return `${cards ? `<div class="cards">${cards}</div>` : ''}${idleList}`
}

const FAMILIES: ToolFamily[] = ['file', 'shell', 'web', 'mcp', 'agent', 'other']

export function renderGate(s: Snapshot, ui: UiState, now: number, t: Strings = EN): string {
  const keys = shownKeys(s, ui)
  const g = s.gate.filter((e) => keys.has(e.agentKey) || !s.agents.some((a) => a.key === e.agentKey) && !ui.only)
  if (!g.length) return ''
  const counts = { running: 0, asking: 0, ok: 0, error: 0, denied: 0 }
  for (const e of g) counts[e.state]++
  const tally = [
    counts.running ? esc(t.runningCount(counts.running)) : '',
    counts.asking ? esc(t.askingCount(counts.asking)) : '',
    counts.ok ? esc(t.doneCount(counts.ok)) : '',
    counts.error ? `<span class="bad-t">${esc(t.failedCount(counts.error))}</span>` : '',
    counts.denied ? `<span class="bad-t">${esc(t.deniedCount(counts.denied))}</span>` : ''
  ]
    .filter(Boolean)
    .join(' · ')
  const head = sectionHead('calls', t.toolCalls, tally, ui)
  if (!sectionOpen(ui, 'calls')) return `<section class="sec gate">${head}</section>`
  const fams = FAMILIES.map((f) => ({ f, n: g.filter((e) => e.family === f).length }))
    .filter((x) => x.n)
    .map((x) => `<button class="fam${ui.family === x.f ? ' on' : ''}" data-action="family" data-family="${x.f}" title="${esc(t.onlyFamily(x.f))}">${x.f} <span class="muted">${x.n}</span></button>`)
    .join('')
  const multi = keys.size > 1
  const rows = g
    .filter((e) => !ui.family || e.family === ui.family)
    .slice(-10)
    .reverse()
    .map((e) => callRow(e, now, multi ? nameOf(s, e.agentKey, t) : null, t))
    .join('')
  return `<section class="sec gate">${head}<div class="sec-body"><div class="fams">${fams}</div><div class="calls">${rows}</div></div></section>`
}

const LOG_ICON: Record<LogEntry['kind'], string> = { prompt: '›', spawn: '+', done: '✓', edit: '✎', error: '✗', denied: '⊘', asking: '?', compact: '↺', turn: '·' }

export function renderLog(s: Snapshot, ui: UiState, now: number, t: Strings = EN): string {
  const keys = shownKeys(s, ui)
  // "Turn done" rows repeat what the cards already say; the activity list keeps the events.
  const log = s.log.filter((l) => l.kind !== 'turn' && (keys.has(l.agentKey) || (!ui.only && !s.agents.some((a) => a.key === l.agentKey))))
  if (!log.length) return ''
  const latest = log[log.length - 1]
  const head = sectionHead('log', t.activity, t.latest(ago(latest.at, now)), ui)
  if (!sectionOpen(ui, 'log')) return `<section class="sec log">${head}</section>`
  const multi = new Set(log.map((l) => l.agentKey)).size > 1
  let prev = ''
  const rows = log
    .slice(-12)
    .reverse()
    .map((l) => {
      // In a mixed list the agent's name heads each run of its rows instead of repeating on every row.
      const who = multi && l.agentKey !== prev ? `<div class="log-who sub-t ell">${esc(nameOf(s, l.agentKey, t))}</div>` : ''
      prev = l.agentKey
      return `${who}<div class="log-row k-${l.kind}"><span class="ico">${LOG_ICON[l.kind]}</span><span class="ell" title="${esc(l.text)}">${esc(l.text)}</span><span class="muted">${ago(l.at, now)}</span></div>`
    })
    .join('')
  return `<section class="sec log">${head}<div class="sec-body">${rows}</div></section>`
}

export function renderEmpty(s: Snapshot, t: Strings = EN): string {
  return `<section class="empty">
  <div class="empty-title">${esc(s.note ? t[s.note] : t.noAgentsShort)}</div>
  <p class="sub-t">${esc(t.emptyHelp)}</p>
  <p class="muted small">${esc(t.readOnly)} <button class="quiet-link" data-action="github" title="${REPO_URL}">${esc(t.onGithub)}</button></p>
  <button class="primary" data-action="demo">${esc(t.tryDemo)}</button>
</section>`
}

export interface Rendered {
  header: string
  alerts: string
  agents: string
  remote: string
  gate: string
  log: string
  footer: string
}

/** A quiet line at the end of the panel, once there is something above it. */
export function renderFooter(s: Snapshot, t: Strings = EN): string {
  if (!s.agents.length && !s.remote.length) return ''
  return `<footer class="foot"><span class="ver">Pitwall ${esc(VERSION)}</span><span class="dot-sep">·</span><button class="quiet-link" data-action="github" title="${esc(t.starFooterTip)}">${esc(t.starFooter)}</button></footer>`
}

/** Draws every section in the language the Language setting names; `auto` follows `appLocale`, Orca's own language. */
export function render(s: Snapshot, ui: UiState, now: number, appLocale?: string): Rendered {
  const t = strings(resolveLocale(s.language, appLocale))
  return {
    header: renderHeader(s, ui, t),
    alerts: renderAlerts(s, now, t),
    agents: renderAgents(s, ui, now, t),
    remote: renderRemote(s, ui, now, t),
    gate: renderGate(s, ui, now, t),
    log: renderLog(s, ui, now, t),
    footer: renderFooter(s, t)
  }
}
