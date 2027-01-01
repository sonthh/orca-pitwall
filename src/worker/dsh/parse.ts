// Incremental parser for a DeepSeek Harness session (session.v4.jsonl, plain or in zstd frames).
// One JSON record per line: `{ type, seq, time, data }`. Feed it complete lines in order. The format is
// undocumented: unknown records are skipped and missing fields are tolerated.
//
// DSH records the model and its context window but no token counts, so there is nothing honest to put in
// a context gauge: `usageKnown` stays false and the card shows the model without a percentage.
import { newTurn, type ParserEvent, type SessionStats, type ToolResult, type ToolUse, type Turn } from '../adapter'
import { mask, oneLine, summarizeTool } from '../summarize'

type Obj = Record<string, unknown>

const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

const EDITS = /^(write|edit|multi_?edit|write_file|edit_file|create_file|apply_patch|str_replace(_editor)?)$/i

/** Text the harness puts in a user message for the model, not what the person typed. */
function isInjected(text: string): boolean {
  return text.startsWith('<')
}

export class DshParser implements SessionStats {
  model: string | null = null
  effort: string | null = null
  cwd: string | null = null
  readonly ctxTokens = 0
  readonly outTokens = 0
  readonly requests = 0
  readonly usageKnown = false
  compactions = 0
  lastAt = 0
  reportedWindow: number | null = null
  turn: Turn | null = null
  lastTurn: Turn | null = null

  onTool: (use: ToolUse) => void = () => {}
  onResult: (id: string, result: ToolResult) => void = () => {}

  private rows = 0
  private knownRows = 0
  private readonly open = new Map<string, ToolUse>()

  constructor(private readonly onEvent: (e: ParserEvent) => void = () => {}) {}

  formatUnknown(): boolean {
    return this.rows > 40 && this.knownRows === 0
  }

  turnView(): Turn | null {
    return this.turn
  }

  cacheHitPct(): number | null {
    return null
  }

  line(text: string): void {
    if (!text || text.charCodeAt(0) !== 123) return
    let row: Obj
    try {
      row = JSON.parse(text) as Obj
    } catch {
      return
    }
    if (!row || typeof row !== 'object') return
    this.rows++
    const at = when(row.time) || this.lastAt
    if (at > this.lastAt) this.lastAt = at
    const d = obj(row.data)
    if (!d) return
    switch (row.type) {
      case 'session':
        this.knownRows++
        if (str(d.cwd)) this.cwd = str(d.cwd)
        break
      case 'request/context':
        this.knownRows++
        if (str(d.model)) this.model = str(d.model)
        if (typeof d.contextWindow === 'number' && d.contextWindow > 0) this.reportedWindow = d.contextWindow
        break
      case 'request/header': {
        this.knownRows++
        const config = obj(obj(d.header)?.config)
        if (str(config?.model)) this.model = str(config?.model)
        if (str(config?.reasoningEffort)) this.effort = str(config?.reasoningEffort)
        break
      }
      case 'turn/start':
        this.knownRows++
        if (this.turn) this.closeTurn(at)
        this.turn = newTurn(at)
        break
      case 'turn/end':
        this.knownRows++
        this.closeTurn(at)
        break
      case 'user/message': {
        this.knownRows++
        const text = messageText(d.content).trim()
        if (!text || isInjected(text)) break
        const prompt = oneLine(mask(text), 160)
        if (!this.turn) this.turn = newTurn(at)
        if (this.turn.prompt === prompt) break
        this.turn.prompt = prompt
        this.onEvent({ at, kind: 'prompt', text: prompt })
        break
      }
      case 'tool/call': {
        this.knownRows++
        const name = str(d.name) || 'tool'
        const edit = EDITS.test(name)
        if (this.turn) {
          this.turn.tools++
          if (edit) this.turn.edits++
        }
        const id = str(d.callId)
        if (!id) break
        const use: ToolUse = { id, name, summary: summarizeTool(name, args(d.arguments), this.cwd), at }
        this.open.set(id, use)
        if (this.open.size > 200) this.open.delete(this.open.keys().next().value as string)
        this.onTool(use)
        if (edit) this.onEvent({ at, kind: 'edit', text: `${name} ${use.summary}` })
        break
      }
      case 'tool/result': {
        this.knownRows++
        const id = str(d.toolCallId)
        const isError = obj(d.message)?.isError === true
        if (isError && this.turn) this.turn.errors++
        const use = this.open.get(id)
        this.open.delete(id)
        if (id) this.onResult(id, { isError, denied: false, at })
        if (isError) this.onEvent({ at, kind: 'error', text: `${use ? use.name + ' ' + use.summary : 'tool'} failed`.replace(/\s+/g, ' ') })
        break
      }
      case 'job/registered':
      case 'job/settled':
        this.knownRows++
        break
    }
  }

  private closeTurn(at: number): void {
    const t = this.turn
    if (!t) return
    t.endedAt = Math.max(at, t.startedAt)
    this.lastTurn = t
    this.turn = null
    this.onEvent({ at, kind: 'turn', text: `turn done: ${t.tools} tools, ${t.edits} edits${t.errors ? ', ' + t.errors + ' errors' : ''}` })
  }
}

/** A record's time: epoch milliseconds, epoch seconds or an ISO string. */
function when(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v
  if (typeof v === 'string') {
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : 0
  }
  return 0
}

function args(v: unknown): Obj {
  if (typeof v !== 'string') return obj(v) ?? {}
  if (v.length > 200_000) return {}
  try {
    return obj(JSON.parse(v)) ?? {}
  } catch {
    return {}
  }
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((c) => str(obj(c)?.text))
    .filter(Boolean)
    .join('\n')
}
