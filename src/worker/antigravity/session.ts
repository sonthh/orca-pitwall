// One Antigravity CLI session: its transcript, read as it grows.
import type { ReaderSinks } from '../adapter'
import { JsonlSession } from '../jsonl-session'
import { AntigravityParser } from './parse'

export class AntigravitySession extends JsonlSession<AntigravityParser> {
  constructor(sessionId: string, agentKey: string, sinks: ReaderSinks) {
    super(sessionId, agentKey, sinks, (onEvent) => new AntigravityParser(onEvent, sessionId))
  }
}
