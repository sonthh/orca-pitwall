// File access for the DeepSeek Harness adapter: a session is
// <dshDir>/sessions/<workspace slug>/<session id>/session.v4.jsonl.zstd (older builds: no .zstd).
// Read-only; never writes anywhere.
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { SessionLocator } from '../adapter'
import { agentHome, isSessionId } from '../home'

/** DSH's home: the setting, else $DSH_HOME, else ~/.dsh. */
export function dshDir(setting?: unknown): string {
  return agentHome(setting, 'DSH_HOME', '.dsh')
}

/** The file names a session has used, the current one first. */
const NAMES = ['session.v4.jsonl.zstd', 'session.v4.jsonl']
/** Folder lists are shared by the sessions looked up together; each session has its own backoff after a miss. */
const LIST_TTL_MS = 2_000

export class DshLocator implements SessionLocator {
  private slugs: string[] = []
  private listedAt = 0
  private readonly found = new Map<string, string>()

  constructor(private readonly root: () => string) {}

  async find(sessionId: string): Promise<string | null> {
    if (!isSessionId(sessionId)) return null
    const sessions = join(this.root(), 'sessions')
    const hit = this.found.get(sessionId)
    if (hit && hit.startsWith(sessions) && (await exists(hit))) return hit
    this.found.delete(sessionId)
    if (Date.now() - this.listedAt > LIST_TTL_MS) {
      this.listedAt = Date.now()
      try {
        const entries = await fs.readdir(sessions, { withFileTypes: true })
        this.slugs = entries.filter((e) => e.isDirectory()).map((e) => e.name)
      } catch {
        this.slugs = []
      }
    }
    for (const slug of this.slugs)
      for (const name of NAMES) {
        const path = join(sessions, slug, sessionId, name)
        if (await exists(path)) {
          this.found.set(sessionId, path)
          return path
        }
      }
    return null
  }

  /** Forgets what it listed and found, so a changed folder setting is searched at once. */
  reset(): void {
    this.listedAt = 0
    this.found.clear()
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}
