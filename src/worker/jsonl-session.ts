// One session of an agent that keeps a single transcript file with one JSON object per line (Codex,
// Antigravity): found once, read as it grows. These agents run on a plan or a key Pitwall cannot price,
// and their subagents are not read: cost and the subagent list stay empty rather than guessed.
import type { SubagentView } from '../shared/types'
import { LOOKUP_DELAYS_MS, wire, type LineParser, type ParserEvent, type ReaderSinks, type SessionLocator, type TranscriptReader } from './adapter'
import { Tail } from './tail'

export class JsonlSession<P extends LineParser> implements TranscriptReader {
  parser: P
  path: string | null = null
  private tail: Tail | null = null
  private lastLookup = 0
  private misses = 0
  private polling: Promise<boolean> | null = null

  constructor(
    readonly sessionId: string,
    readonly agentKey: string,
    private readonly sinks: ReaderSinks,
    private readonly create: (onEvent: (e: ParserEvent) => void) => P
  ) {
    this.parser = this.makeParser()
  }

  private makeParser(): P {
    return wire(this.create, this.sinks)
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

  /** One read at a time: a second caller gets the one under way, or two would feed the same parser. */
  poll(locator: SessionLocator): Promise<boolean> {
    this.polling ??= this.read(locator).finally(() => {
      this.polling = null
    })
    return this.polling
  }

  private async read(locator: SessionLocator): Promise<boolean> {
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
      this.sinks.reset()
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
