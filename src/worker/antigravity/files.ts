// File access for the Antigravity CLI adapter: a session's transcript is
// <dir>/brain/<session id>/.system_generated/logs/transcript.jsonl. Read-only; never writes anywhere.
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { SessionLocator } from '../adapter'
import { agentHome, isSessionId } from '../home'

/** Antigravity CLI's data folder: the setting, else ~/.gemini/antigravity-cli. */
export function antigravityDir(setting?: unknown): string {
  return agentHome(setting, null, join('.gemini', 'antigravity-cli'))
}

export class AntigravityLocator implements SessionLocator {
  constructor(private readonly root: () => string) {}

  async find(sessionId: string): Promise<string | null> {
    if (!isSessionId(sessionId)) return null
    const path = join(this.root(), 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl')
    try {
      await fs.access(path)
      return path
    } catch {
      return null
    }
  }
}
