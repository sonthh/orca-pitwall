// Incremental parser for a Codex CLI rollout (~/.codex/sessions/<y>/<m>/<d>/rollout-<time>-<id>.jsonl).
// Feed it complete lines in order; it keeps running totals and never keeps message text beyond short,
// masked summaries. The format is undocumented and has changed between Codex versions: unknown rows are
// skipped, missing fields are tolerated, and `formatUnknown()` says when nothing at all was understood.
//
// Rows are `{ timestamp, type, payload }`. What is read:
//   session_meta, turn_context           cwd, model, effort
//   event_msg task_started/task_complete turn boundaries (turn_aborted closes one too)
//   event_msg token_count                the latest request's tokens and the window Codex reports
//   event_msg item_completed             the prompt (UserMessage) and each finished tool call
//   response_item *_call / *_call_output tool calls of the kinds this Codex version writes no items for
import { newTurn, type ParserEvent, type SessionStats, type ToolResult, type ToolUse, type Turn } from '../adapter'
import { mask, oneLine, shortPath, summarizeTool } from '../summarize'

interface Row {
  timestamp?: unknown
  type?: unknown
  payload?: unknown
}

interface Usage {
  input_tokens?: unknown
  cached_input_tokens?: unknown
  output_tokens?: unknown
  total_tokens?: unknown
}

/** A tool call the model made, held until its output or a tool item says how to count it. */
interface RawCall {
  kind: string
  use: ToolUse
  edits: number
}

type Obj = Record<string, unknown>

const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/** Text Codex or its host puts in a user message for the model, not what the person typed. */
function isInjected(text: string): boolean {
  return /^(<|# AGENTS|\[Request interrupted)/.test(text)
}

/**
 * What a raw call does, as the tool items name it. Null for code mode's `exec` and `wait`: they run a
 * script whose commands come as items of their own, so they are not calls to count.
 */
function rawKind(type: string, name: string, ns: string): string | null {
  if ((type === 'custom_tool_call' && name === 'exec') || (type === 'function_call' && name === 'wait')) return null
  if (ns.startsWith('mcp__') || name.startsWith('mcp__')) return 'McpToolCall'
  if (name === 'apply_patch') return 'FileChange'
  if (name === 'view_image') return 'ImageView'
  if (/^(shell|shell_command|local_shell|exec_command|write_stdin|unified_exec|container\.exec)$/.test(name)) return 'CommandExecution'
  return name
}

const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm

export class CodexParser implements SessionStats {
  model: string | null = null
  effort: string | null = null
  cwd: string | null = null
  /** The latest request's input plus output: what the next request starts from. */
  ctxTokens = 0
  outTokens = 0
  requests = 0
  compactions = 0
  lastAt = 0
  /** The context window Codex says this session has. */
  reportedWindow: number | null = null
  /** The open turn, if any. */
  turn: Turn | null = null
  lastTurn: Turn | null = null

  onTool: (use: ToolUse) => void = () => {}
  onResult: (id: string, result: ToolResult) => void = () => {}

  private rows = 0
  private knownRows = 0
  private lastCacheHit: number | null = null
  /** Codex repeats the last token_count when a turn starts; the running total tells a new request. */
  private lastTotal = -1
  private lastCompactAt = 0
  /**
   * Kinds of tool this Codex writes finished items for. Which ones differs by version (some write items
   * for patches and MCP calls but not for commands), so raw calls are left out kind by kind.
   */
  private readonly itemKinds = new Set<string>()
  private readonly pending = new Map<string, RawCall>()

  constructor(
    private readonly onEvent: (e: ParserEvent) => void = () => {},
    /** Makes ids this parser has to invent unique across sessions. */
    private readonly scope = ''
  ) {}

  get usageKnown(): boolean {
    return this.requests > 0
  }

  formatUnknown(): boolean {
    return this.rows > 40 && this.knownRows === 0
  }

  turnView(): Turn | null {
    return this.turn
  }

  cacheHitPct(): number | null {
    return this.lastCacheHit
  }

  line(text: string): void {
    if (!text || text.charCodeAt(0) !== 123) return
    let row: Row
    try {
      row = JSON.parse(text) as Row
    } catch {
      return
    }
    if (!row || typeof row !== 'object') return
    this.rows++
    const t = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
    const at = Number.isFinite(t) ? t : this.lastAt
    if (at > this.lastAt) this.lastAt = at
    const p = obj(row.payload)
    if (!p) return
    switch (row.type) {
      case 'session_meta':
        this.knownRows++
        if (str(p.cwd)) this.cwd = str(p.cwd)
        break
      case 'turn_context':
        this.knownRows++
        if (str(p.model)) this.model = str(p.model)
        if (str(p.effort)) this.effort = str(p.effort)
        if (str(p.cwd)) this.cwd = str(p.cwd)
        break
      case 'compacted':
        this.knownRows++
        this.compacted(at)
        break
      case 'event_msg':
        this.event(p, at)
        break
      case 'response_item':
        this.raw(p, at)
        break
    }
  }

  private event(p: Obj, at: number): void {
    switch (p.type) {
      case 'task_started': {
        this.knownRows++
        // A turn that never reported its end (Codex was closed) ends where the next one starts.
        if (this.turn) this.closeTurn(at)
        const started = num(p.started_at) * 1000
        this.turn = newTurn(started && Math.abs(started - at) < 60_000 ? Math.min(started, at) : at)
        if (num(p.model_context_window)) this.reportedWindow = num(p.model_context_window)
        break
      }
      case 'task_complete':
      case 'turn_aborted':
        this.knownRows++
        if (this.turn) this.closeTurn(at)
        break
      case 'token_count':
        this.knownRows++
        this.tokens(obj(p.info))
        break
      case 'item_completed':
        this.knownRows++
        this.item(obj(p.item), at, num(p.started_at_ms))
        break
      case 'user_message':
        // Older Codex: the prompt as its own event.
        this.knownRows++
        this.prompt(str(p.message), at)
        break
      case 'context_compacted':
        this.knownRows++
        this.compacted(at)
        break
    }
  }

  private tokens(info: Obj | null): void {
    // Codex also sends token_count with no usage, to report rate limits.
    const last = obj(info?.last_token_usage) as Usage | null
    if (!info || !last) return
    if (num(info.model_context_window)) this.reportedWindow = num(info.model_context_window)
    const total = obj(info.total_token_usage) as Usage | null
    if (total) {
      const sum = num(total.total_tokens) || num(total.input_tokens) + num(total.output_tokens)
      if (sum === this.lastTotal) {
        // Not a request. After a compaction Codex restates the context's size this way.
        this.ctxTokens = contextOf(last) || this.ctxTokens
        return
      }
      this.lastTotal = sum
    }
    const input = num(last.input_tokens)
    const output = num(last.output_tokens)
    this.requests++
    this.outTokens += output
    this.ctxTokens = contextOf(last)
    this.lastCacheHit = input > 0 ? Math.min(100, (num(last.cached_input_tokens) / input) * 100) : null
  }

  private compacted(at: number): void {
    // One compaction can be written as a row and as an event.
    if (at - this.lastCompactAt < 5000) return
    this.lastCompactAt = at
    this.compactions++
    this.onEvent({ at, kind: 'compact', text: 'context compacted' })
  }

  private closeTurn(at: number): void {
    const t = this.turn
    if (!t) return
    t.endedAt = Math.max(at, t.startedAt)
    this.lastTurn = t
    this.turn = null
    this.onEvent({ at, kind: 'turn', text: `turn done: ${t.tools} tools, ${t.edits} edits${t.errors ? ', ' + t.errors + ' errors' : ''}` })
  }

  private prompt(text: string, at: number): void {
    const raw = text.trim()
    if (!raw || isInjected(raw)) return
    const prompt = oneLine(mask(raw), 160)
    // A prompt with no task_started before it (older Codex) opens the turn itself.
    if (!this.turn) this.turn = newTurn(at)
    if (this.turn.prompt === prompt) return
    this.turn.prompt = prompt
    this.onEvent({ at, kind: 'prompt', text: prompt })
  }

  /** A finished item: the prompt, a command, a patch, an MCP call, a web search. */
  private item(item: Obj | null, at: number, startedAt: number): void {
    if (!item) return
    const type = str(item.type)
    if (type === 'UserMessage') {
      const parts = Array.isArray(item.content) ? item.content : []
      this.prompt(parts.map((c) => str(obj(c)?.text)).filter(Boolean).join('\n'), at)
      return
    }
    const status = str(item.status)
    let name: string
    let summary: string
    let failed = status === 'failed'
    let edits = 0
    if (type === 'CommandExecution') {
      name = 'shell'
      const c = item.command
      // `command` is the argv Codex ran, a shell and its script: the script is the part worth reading.
      const command = Array.isArray(c) ? str(c[c.length - 1]) : str(c)
      summary = summarizeTool(name, { command })
      if (typeof item.exit_code === 'number' && item.exit_code !== 0) failed = true
    } else if (type === 'FileChange') {
      name = 'apply_patch'
      const files = Object.keys(obj(item.changes) ?? {})
      edits = Math.max(1, files.length)
      summary = this.fileSummary(files)
    } else if (type === 'McpToolCall') {
      name = `mcp__${str(item.server) || 'mcp'}__${str(item.tool) || 'tool'}`
      summary = summarizeTool(name, item.arguments)
      if (obj(item.result)?.isError === true) failed = true
    } else if (type === 'WebSearch' || (type === 'Extension' && str(item.kind) === 'web.search')) {
      name = 'web_search'
      summary = oneLine(mask(str(item.query) || str(obj(item.action)?.url)))
    } else if (type === 'ImageView') {
      name = 'view_image'
      summary = str(item.path) ? shortPath(str(item.path), this.cwd) : ''
    } else return
    const id = str(item.id) || `codex-item-${this.scope}-${this.rows}`
    // The raw calls of this kind are these same calls: the item is the one that counts.
    this.itemKinds.add(type)
    for (const [callId, call] of this.pending) if (callId === id || call.kind === type) this.pending.delete(callId)
    const use: ToolUse = { id, name, summary, at: startedAt && startedAt <= at ? startedAt : at }
    this.finished(use, { isError: failed, denied: status === 'declined', at }, edits)
  }

  /** A model's tool call, for kinds of tool this Codex writes no items for: counted when its output arrives. */
  private raw(p: Obj, at: number): void {
    const type = str(p.type)
    const id = str(p.call_id)
    if (type === 'function_call' || type === 'custom_tool_call' || type === 'local_shell_call') {
      this.knownRows++
      const called = str(p.name) || (type === 'local_shell_call' ? 'shell' : 'tool')
      const ns = str(p.namespace)
      const kind = rawKind(type, called, ns)
      if (!id || !kind || this.itemKinds.has(kind)) return
      const name = ns.startsWith('mcp__') ? `${ns}__${called}` : called
      let summary: string
      let edits = 0
      if (called === 'apply_patch') {
        const patch = str(p.input) || str(args(p.arguments).input) || str(args(p.arguments).patch)
        const files = [...patch.slice(0, 200_000).matchAll(PATCH_FILE)].map((m) => m[1].trim())
        edits = Math.max(1, files.length)
        summary = this.fileSummary(files)
      } else {
        const a = type === 'local_shell_call' ? (obj(p.action) ?? {}) : args(p.arguments)
        const command = Array.isArray(a.command) ? a.command.map(str).join(' ') : str(a.command) || str(a.cmd)
        summary = command ? summarizeTool('shell', { command }) : summarizeTool(name, a, this.cwd) || oneLine(mask(str(p.input)))
      }
      this.pending.set(id, { kind, use: { id, name, summary, at }, edits })
      if (this.pending.size > 200) this.pending.delete(this.pending.keys().next().value as string)
    } else if (type === 'function_call_output' || type === 'custom_tool_call_output' || type === 'local_shell_call_output') {
      this.knownRows++
      const call = this.pending.get(id)
      if (!call) return
      this.pending.delete(id)
      this.finished(call.use, { isError: outputFailed(p.output), denied: false, at }, call.edits)
    } else if (type === 'message' || type === 'reasoning') this.knownRows++
  }

  private finished(use: ToolUse, result: ToolResult, edits: number): void {
    const t = this.turn
    if (t) {
      t.tools++
      t.edits += edits
      if (result.isError) t.errors++
    }
    this.onTool(use)
    this.onResult(use.id, result)
    if (result.denied) this.onEvent({ at: result.at, kind: 'denied', text: `${use.name} denied` })
    else if (result.isError) this.onEvent({ at: result.at, kind: 'error', text: `${use.name} ${use.summary} failed`.replace(/\s+/g, ' ') })
    else if (edits) this.onEvent({ at: result.at, kind: 'edit', text: `${use.name} ${use.summary}` })
  }

  private fileSummary(files: string[]): string {
    if (!files.length) return ''
    return oneLine(mask(shortPath(files[0], this.cwd) + (files.length > 1 ? ` +${files.length - 1} more` : '')))
  }
}

/** The context a usage record stands for; a restated size comes as a total with no input or output. */
function contextOf(u: Usage): number {
  return num(u.input_tokens) + num(u.output_tokens) || num(u.total_tokens)
}

/** A function call's arguments are a JSON string. */
function args(v: unknown): Obj {
  if (typeof v !== 'string') return obj(v) ?? {}
  if (v.length > 200_000) return {}
  try {
    return obj(JSON.parse(v)) ?? {}
  } catch {
    return {}
  }
}

/** Whether a command's output reports a failure: Codex writes the exit code in the text or in a JSON envelope. */
function outputFailed(output: unknown): boolean {
  const text = (typeof output === 'string' ? output : Array.isArray(output) ? output.map((o) => str(obj(o)?.text)).join('\n') : str(obj(output)?.content)).slice(0, 2000)
  const m = /Process exited with code (-?\d+)/.exec(text) ?? /"exit_code"\s*:\s*(-?\d+)/.exec(text)
  return m ? m[1] !== '0' : false
}
