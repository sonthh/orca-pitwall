// File access for the Codex adapter: where its rollout transcripts live, and finding one by session id.
// Read-only; never writes anywhere.
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { SessionLocator } from '../adapter'
import { agentHome, isSessionId } from '../home'

/** Codex's home: the setting, else $CODEX_HOME, else ~/.codex. */
export function codexDir(setting?: unknown): string {
  return agentHome(setting, 'CODEX_HOME', '.codex')
}

/** Day folders looked at, newest first: a session older than that has no live agent to show. */
const MAX_DAYS = 120
/** Folder lists are shared by the sessions looked up together; each session has its own backoff after a miss. */
const LIST_TTL_MS = 2_000

/**
 * Finds <codexDir>/sessions/<yyyy>/<mm>/<dd>/rollout-<time>-<sessionId>.jsonl. Day folders are read
 * newest first and the search stops at the first hit, so a live session costs one or two folder reads.
 */
export class RolloutLocator implements SessionLocator {
  private days: string[] = []
  private listedAt = 0
  private readonly found = new Map<string, string>()

  constructor(private readonly root: () => string) {}

  async find(sessionId: string): Promise<string | null> {
    if (!isSessionId(sessionId)) return null
    const root = this.root()
    const hit = this.found.get(sessionId)
    // A hit under another root is stale: the folder setting changed.
    if (hit && hit.startsWith(root) && (await exists(hit))) return hit
    this.found.delete(sessionId)
    if (Date.now() - this.listedAt > LIST_TTL_MS) {
      this.listedAt = Date.now()
      this.days = await listDays(join(root, 'sessions'))
    }
    const suffix = `-${sessionId}.jsonl`
    for (const day of this.days) {
      let names: string[]
      try {
        names = await fs.readdir(day)
      } catch {
        continue
      }
      const name = names.find((n) => n.startsWith('rollout-') && n.endsWith(suffix))
      if (name) {
        const path = join(day, name)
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

/** sessions/<yyyy>/<mm>/<dd>, newest first, at most MAX_DAYS of them. */
async function listDays(sessions: string): Promise<string[]> {
  const days: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth === 3) {
      days.push(dir)
      return
    }
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    const names = entries
      .filter((e) => e.isDirectory() && /^\d{2,4}$/.test(e.name))
      .map((e) => e.name)
      .sort()
      .reverse()
    for (const n of names) {
      if (days.length >= MAX_DAYS) return
      await walk(join(dir, n), depth + 1)
    }
  }
  await walk(sessions, 0)
  return days
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}
