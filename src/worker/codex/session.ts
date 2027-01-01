// One Codex CLI session: its rollout transcript, read as it grows, and the view it gives.
// Codex runs on a plan or a key Pitwall cannot price, and its subagents are not read: cost stays
// empty and the subagent list stays empty rather than guessed.
import type { SubagentView } from '../../shared/types'
import { LOG_HORIZON_MS, LOOKUP_DELAYS_MS, type ReaderSinks, type SessionLocator, type TranscriptReader } from '../adapter'
import { Tail } from '../tail'
import { CodexParser } from './parse'

export class CodexSession implements TranscriptReader {
  parser: CodexParser
  path: string | null = null
  private tail: Tail | null = null
  private lastLookup = 0
  private misses = 0

  constructor(
    readonly sessionId: string,
    readonly agentKey: string,
    private readonly sinks: ReaderSinks
  ) {
    this.parser = this.makeParser()
  }

  private makeParser(): CodexParser {
    // History older than the horizon is counted in the turns but stays out of the lists.
    const fresh = (at: number) => Date.now() - at < LOG_HORIZON_MS
    const p = new CodexParser((e) => {
      if (fresh(e.at)) this.sinks.event(e)
    })
    const shown = new Set<string>()
    p.onTool = (use) => {
      if (!fresh(use.at)) return
      shown.add(use.id)
      if (shown.size > 500) shown.clear()
      this.sinks.tool(use)
    }
    p.onResult = (id, res) => {
      if (shown.has(id)) this.sinks.result(id, res)
    }
    return p
  }

  get found(): boolean {
    return this.tail !== null
  }

  get loading(): boolean {
    return this.tail !== null && !this.tail.caughtUp
  }

  lastActivity(): number {
    return Math.max(this.tail?.mtime ?? 0, this.parser.lastAt)
  }

  async poll(locator: SessionLocator): Promise<boolean> {
    if (!this.tail) {
      const wait = LOOKUP_DELAYS_MS[Math.min(this.misses, LOOKUP_DELAYS_MS.length - 1)]
      if (Date.now() - this.lastLookup < wait) return false
      this.lastLookup = Date.now()
      this.path = await locator.find(this.sessionId)
      if (!this.path) {
        this.misses++
        return false
      }
      this.misses = 0
      this.tail = new Tail(this.path)
    }
    // A rewritten file is read from the start, so the parser starts over first, or every request counts twice.
    const restart = () => {
      this.parser = this.makeParser()
    }
    const r = await this.tail.poll((l) => this.parser.line(l), undefined, restart)
    if (r === 'gone') {
      this.tail = null
      restart()
      return true
    }
    return r !== 'none'
  }

  retry(): void {
    this.misses = 0
    this.lastLookup = 0
  }

  totalCost(): number | null {
    return null
  }

  turnSubCost(): number {
    return 0
  }

  subagents(_now: number): SubagentView[] {
    return []
  }
}
