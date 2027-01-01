// Where an agent keeps its data: a setting when one is given, else its environment variable (if it has one), else a
// folder in the home directory. `~` expands, and trailing slashes go.
import { homedir } from 'node:os'
import { join } from 'node:path'

export function agentHome(setting: unknown, envName: string | null, fallback: string): string {
  const raw = typeof setting === 'string' && setting.trim() ? setting.trim() : (envName && process.env[envName]) || join(homedir(), fallback)
  const expanded = raw === '~' || /^~[\\/]/.test(raw) ? join(homedir(), raw.slice(1)) : raw
  return expanded.length > 1 ? expanded.replace(/[\\/]+$/, '') || expanded : expanded
}

/** A session id that is safe to put in a file name: no separators, no dots-only, a sane length. */
export function isSessionId(id: string): boolean {
  return /^[A-Za-z0-9_-]{8,80}$/.test(id)
}
