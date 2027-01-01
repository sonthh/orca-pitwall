// One Codex CLI session: its rollout transcript, read as it grows.
import type { ReaderSinks } from '../adapter'
import { JsonlSession } from '../jsonl-session'
import { CodexParser } from './parse'

export class CodexSession extends JsonlSession<CodexParser> {
  constructor(sessionId: string, agentKey: string, sinks: ReaderSinks) {
    super(sessionId, agentKey, sinks, (onEvent) => new CodexParser(onEvent, sessionId))
  }
}
