// The seam between Pitwall and one kind of agent. Orca says which agents run and what state they are
// in; an adapter reads that agent's own transcript for everything else (model, context, turns, cost).
// An adapter is a folder next to this file (claude/, codex/, dsh/) and one entry in the list the
// worker builds in index.ts. An agent with no adapter still gets a card: state and tool calls only.
import type { BackgroundView, SubagentView, TurnView } from '../shared/types'

/** One prompt and the work that followed it. */
export interface Turn {
  startedAt: number
  endedAt: number | null
  prompt: string
  tools: number
  edits: number
  errors: number
  agents: number
  costAtStart: number
  costUsd: number | null
}

export function newTurn(startedAt: number): Turn {
  return { startedAt, endedAt: null, prompt: '', tools: 0, edits: 0, errors: 0, agents: 0, costAtStart: 0, costUsd: null }
}

export function turnView(t: Turn | null): TurnView | null {
  if (!t) return null
  return { startedAt: t.startedAt, endedAt: t.endedAt, prompt: t.prompt, tools: t.tools, edits: t.edits, errors: t.errors, agents: t.agents, costUsd: t.costUsd }
}

/** A tool call a transcript recorded, for the tool call list. */
export interface ToolUse {
  id: string
  name: string
  summary: string
  at: number
}

export interface ToolResult {
  isError: boolean
  denied: boolean
  at: number
}

/** Something a transcript says happened, for the activity list. */
export interface ParserEvent {
  at: number
  kind: 'prompt' | 'spawn' | 'done' | 'edit' | 'error' | 'denied' | 'compact' | 'turn'
  text: string
}

/** Answers "where is this session's transcript", when it is on this machine. */
export interface SessionLocator {
  find(sessionId: string): Promise<string | null>
}

/** The running totals an adapter's parser keeps. */
export interface SessionStats {
  model: string | null
  effort: string | null
  cwd: string | null
  /** Tokens of the latest request: what the context gauge shows. */
  ctxTokens: number
  outTokens: number
  requests: number
  compactions: number
  /** Time of the newest row read, 0 before the first. */
  lastAt: number
  /** The context window the agent itself reports for this session; it beats any model table. */
  reportedWindow?: number | null
  /** False when the transcript holds no token usage (yet, or ever): no context gauge rather than 0%. */
  usageKnown?: boolean
  /** Background work the agent left running or scheduled, for agents that have any. */
  bg?: { pending(now: number, idleSince: number | null): BackgroundView[] } | null
  /** The transcript has rows, and none of them is one this parser knows. */
  formatUnknown(): boolean
  /** The turn still open, if any. */
  turnView(): Turn | null
  readonly lastTurn: Turn | null
  /** Share of the latest prompt served from cache, when the agent reports it. */
  cacheHitPct(): number | null
}

/** One session's transcript, read as it grows. */
export interface TranscriptReader {
  /** The transcript file is on this machine. */
  readonly found: boolean
  /** Found but not read to the end yet: every number is still a partial sum. */
  readonly loading: boolean
  /** Found, but in an encoding this Orca cannot decode; its numbers stay hidden. */
  readonly undecodable?: boolean
  readonly parser: SessionStats
  /** When the transcript (or a subagent's) last grew, 0 when unknown. */
  lastActivity(): number
  /** Reads what was appended since the last poll; true when anything changed. */
  poll(locator: SessionLocator): Promise<boolean>
  /** Look for a transcript that was not found again on the next poll, whatever the backoff says. */
  retry(): void
  /** Cost of the session, or null when Pitwall cannot price it. */
  totalCost(): number | null
  turnSubCost(): number
  subagents(now: number): SubagentView[]
}

/** Where the tool calls and events a reader finds in a transcript go. */
export interface ReaderSinks {
  tool(use: ToolUse): void
  result(id: string, result: ToolResult): void
  event(e: ParserEvent): void
  /** The transcript is about to be read from the start again: drop what it reported before. */
  reset(): void
}

/** A parser fed one line at a time, which reports the tool calls it finds. */
export interface LineParser extends SessionStats {
  onTool: (use: ToolUse) => void
  onResult: (id: string, result: ToolResult) => void
  line(text: string): void
}

/** Events older than this when they are read are history: counted, not listed. */
export const LOG_HORIZON_MS = 30 * 60 * 1000
/** Lookup backoff for a transcript that is not on this machine (remote host, another home folder). */
export const LOOKUP_DELAYS_MS = [3_000, 3_000, 10_000, 30_000, 120_000, 300_000]

/** Connects a new parser to the lists. History older than the horizon counts in the turns but stays out of them. */
export function wire<P extends LineParser>(create: (onEvent: (e: ParserEvent) => void) => P, sinks: ReaderSinks): P {
  const fresh = (at: number) => Date.now() - at < LOG_HORIZON_MS
  const p = create((e) => {
    if (fresh(e.at)) sinks.event(e)
  })
  const shown = new Set<string>()
  p.onTool = (use) => {
    if (!fresh(use.at)) return
    shown.add(use.id)
    if (shown.size > 500) shown.delete(shown.values().next().value as string)
    sinks.tool(use)
  }
  p.onResult = (id, res) => {
    if (shown.delete(id)) sinks.result(id, res)
  }
  return p
}

/** One kind of agent Pitwall can read. */
export interface Adapter {
  /** The agent kinds Orca reports that this adapter reads, lower case. */
  kinds: readonly string[]
  locator: SessionLocator
  open(sessionId: string, agentKey: string): TranscriptReader
}
