// Incremental parser for an Antigravity CLI transcript (transcript.jsonl), one step per line:
// `{ step_index, source, type, status, created_at, content, model?, tool_calls? }`. Feed it complete
// lines in order. The format is undocumented; the fields read here are the ones Orca itself reads.
//
//   USER_INPUT         the prompt, inside <USER_REQUEST>…</USER_REQUEST>
//   PLANNER_RESPONSE   the model's step: its text and `tool_calls`; one with no calls ends the turn
//   any other type     a tool's outcome, at the step right after the call (the 2nd call's is one further)
//
// It names no context window, so there is no context gauge.
import { newTurn, type ParserEvent, type SessionStats, type ToolResult, type ToolUse, type Turn } from '../adapter'
import { mask, oneLine, shortPath, summarizeTool } from '../summarize'

type Obj = Record<string, unknown>

const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

const EDITS = new Set(['write_to_file', 'write_file', 'edit_file', 'multi_edit', 'replace_file_content', 'multi_replace_file_content'])
const PATHS = ['TargetFile', 'AbsolutePath', 'Path', 'path', 'DirectoryPath', 'SearchPath', 'file_path']

export class AntigravityParser implements SessionStats {
  model: string | null = null
  readonly effort = null
  readonly cwd = null
  readonly ctxTokens = 0
  readonly usageKnown = false
  outTokens = 0
  requests = 0
  readonly compactions = 0
  lastAt = 0
  turn: Turn | null = null
  lastTurn: Turn | null = null

  onTool: (use: ToolUse) => void = () => {}
  onResult: (id: string, result: ToolResult) => void = () => {}

  private rows = 0
  private knownRows = 0
  private lastStep = -1
  /** Calls with no outcome yet, by the step their outcome is written at. */
  private readonly open = new Map<number, ToolUse>()
  /** The newest step whose calls were counted: a step is written again as its status changes. */
  private counted = -1

  constructor(
    private readonly onEvent: (e: ParserEvent) => void = () => {},
    /** Steps are numbered per session: this keeps two sessions' calls apart. */
    private readonly scope = ''
  ) {}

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
    this.rows++
    const t = Date.parse(str(row.created_at))
    const at = Number.isFinite(t) ? t : this.lastAt
    if (at > this.lastAt) this.lastAt = at
    const type = str(row.type).toUpperCase()
    const source = str(row.source).toUpperCase()
    const step = typeof row.step_index === 'number' ? row.step_index : this.lastStep + 1
    this.lastStep = Math.max(this.lastStep, step)
    if (type === 'USER_INPUT' || type === 'REQUEST') {
      this.knownRows++
      // Only what the person sent; Antigravity also files notices for the model as input.
      if (!source || source.startsWith('USER')) this.prompt(str(row.content), at)
    } else if (type === 'PLANNER_RESPONSE') {
      this.knownRows++
      this.planner(row, step, at)
    } else if (type !== 'SYSTEM_MESSAGE') this.outcome(str(row.status).toUpperCase(), step, at)
  }

  private prompt(content: string, at: number): void {
    const inner = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)
    const raw = (inner ? inner[1] : content).trim()
    if (!raw || (!inner && raw.startsWith('<'))) return
    if (this.turn) this.closeTurn(at)
    this.turn = newTurn(at)
    this.turn.prompt = oneLine(mask(raw), 160)
    this.onEvent({ at, kind: 'prompt', text: this.turn.prompt })
  }

  private planner(row: Obj, step: number, at: number): void {
    if (str(row.model)) this.model = str(row.model)
    const calls = Array.isArray(row.tool_calls) ? row.tool_calls : []
    const running = str(row.status).toUpperCase() === 'RUNNING'
    if (!running) {
      this.requests++
      this.outTokens += num(row.output_tokens)
    }
    if (calls.length && step > this.counted) {
      this.counted = step
      // Work with no prompt before it: the agent woke up on its own.
      if (!this.turn) this.turn = newTurn(at)
      for (const [i, c] of calls.entries()) {
        const name = str(obj(c)?.name).trim() || 'tool'
        const use: ToolUse = { id: `agy-${this.scope}-${step}-${i}`, name, summary: summary(name, obj(obj(c)?.args) ?? {}), at }
        this.turn.tools++
        this.open.set(step + 1 + i, use)
        this.onTool(use)
        if (EDITS.has(name)) {
          this.turn.edits++
          this.onEvent({ at, kind: 'edit', text: `${name} ${use.summary}` })
        }
      }
    }
    if (!calls.length && !running) this.closeTurn(at)
  }

  private outcome(status: string, step: number, at: number): void {
    const use = this.open.get(step)
    if (!use || status === 'RUNNING' || status === 'PENDING') return
    this.open.delete(step)
    const isError = /ERROR|FAIL/.test(status)
    this.onResult(use.id, { isError, denied: false, at })
    if (!isError) return
    if (this.turn) this.turn.errors++
    this.onEvent({ at, kind: 'error', text: `${use.name} ${use.summary} failed` })
  }

  private closeTurn(at: number): void {
    const t = this.turn
    if (!t) return
    t.endedAt = Math.max(at, t.startedAt)
    this.lastTurn = t
    this.turn = null
    this.open.clear()
    this.onEvent({ at, kind: 'turn', text: `turn done: ${t.tools} tools, ${t.edits} edits${t.errors ? ', ' + t.errors + ' errors' : ''}` })
  }
}

/** Argument values are often JSON strings inside the string: "\"npm test\"" is npm test. */
function plain(v: unknown): string {
  const s = str(v).trim()
  if (!s.startsWith('"')) return s
  try {
    return str(JSON.parse(s))
  } catch {
    return s.replace(/^"|"$/g, '')
  }
}

function summary(name: string, args: Obj): string {
  const command = plain(args.CommandLine)
  if (command) return summarizeTool('shell', { command })
  const query = plain(args.Query) || plain(args.query) || plain(args.Pattern)
  if (query) return oneLine(mask(query))
  const path = PATHS.map((k) => plain(args[k])).find(Boolean)
  if (path) return oneLine(mask(shortPath(path)))
  const url = plain(args.Url)
  return url ? summarizeTool('WebFetch', { url }) : summarizeTool(name, args)
}
