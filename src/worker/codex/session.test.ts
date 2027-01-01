import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import * as c from '../../../test/codex'
import type { ParserEvent, ReaderSinks, ToolResult, ToolUse } from '../adapter'
import { RolloutLocator } from './files'
import { CodexSession } from './session'

const ID = '01a25650-2ae8-7b30-8003-d42f106d680e'
const iso = (at: number) => new Date(at).toISOString()

/** A command item with a real clock, so it can be recent or old. */
const commandAt = (at: number, id: string, script: string) =>
  JSON.stringify({ timestamp: iso(at), type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id, command: ['/bin/zsh', '-lc', script], status: 'completed', exit_code: 0 }, started_at_ms: at - 100, completed_at_ms: at } })

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'pitwall-codex-'))
  const day = join(root, 'sessions', '2026', '01', '01')
  mkdirSync(day, { recursive: true })
  const uses: ToolUse[] = []
  const results = new Map<string, ToolResult>()
  const events: ParserEvent[] = []
  const sinks: ReaderSinks = { tool: (u) => uses.push(u), result: (id, r) => results.set(id, r), event: (e) => events.push(e), reset() {} }
  return { root, file: join(day, `rollout-2026-01-01T10-00-00-${ID}.jsonl`), locator: new RolloutLocator(() => root), session: new CodexSession(ID, 's:' + ID, sinks), uses, results, events }
}

test('reads a rollout as it grows; history counts in the turn but stays out of the lists', async () => {
  const { root, file, locator, session, uses, results, events } = setup()
  try {
    assert.equal(session.found, false)
    writeFileSync(file, [c.meta(0), c.taskStarted(0), c.turnContext(0), c.userMessage(1, 'old prompt'), c.command(2, 'exec-old', 'npm test'), c.tokens(3, { input: 1000, output: 10 }, 1010)].join('\n') + '\n')
    assert.equal(await session.poll(locator), true)
    assert.equal(session.found, true)
    assert.equal(session.loading, false)
    assert.equal(session.parser.turnView()!.tools, 1)
    assert.equal(uses.length, 0, 'a call from 2026-01-01 is history')
    assert.equal(events.length, 0)
    assert.equal(session.totalCost(), null)
    assert.deepEqual(session.subagents(Date.now()), [])

    appendFileSync(file, commandAt(Date.now() - 1000, 'exec-new', 'npm run build') + '\n')
    assert.equal(await session.poll(locator), true)
    assert.equal(session.parser.turnView()!.tools, 2)
    assert.deepEqual(uses.map((u) => u.id), ['exec-new'])
    assert.equal(results.get('exec-new')!.isError, false)
    assert.equal(results.has('exec-old'), false)
    assert.equal(await session.poll(locator), false)
    assert.ok(session.lastActivity() > Date.now() - 60_000)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a rewritten rollout is read from the start with fresh totals', async () => {
  const { root, file, locator, session } = setup()
  try {
    writeFileSync(file, [c.taskStarted(0), c.userMessage(1, 'a fairly long first prompt'), c.tokens(2, { input: 5000, output: 50 }, 5050), c.tokens(3, { input: 6000, output: 50 }, 11_100)].join('\n') + '\n')
    await session.poll(locator)
    assert.equal(session.parser.requests, 2)
    writeFileSync(file, [c.taskStarted(0), c.tokens(2, { input: 100, output: 5 }, 105)].join('\n') + '\n')
    assert.equal(await session.poll(locator), true)
    assert.equal(session.parser.requests, 1)
    assert.equal(session.parser.ctxTokens, 105)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a retry while the file is being looked up does not read it twice', async () => {
  const { root, file, session } = setup()
  try {
    writeFileSync(file, [c.taskStarted(0), c.tokens(1, { input: 100, output: 5 }, 105)].join('\n') + '\n')
    const slow = { find: () => new Promise<string>((r) => setTimeout(() => r(file), 20)) }
    const first = session.poll(slow)
    session.retry()
    await Promise.all([first, session.poll(slow)])
    assert.equal(session.parser.requests, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the 501st recent call gets its result like any other', async () => {
  const { root, file, locator, session, results } = setup()
  try {
    const now = Date.now()
    writeFileSync(file, Array.from({ length: 510 }, (_, i) => commandAt(now - 1000, 'exec-' + i, 'ls')).join('\n') + '\n')
    await session.poll(locator)
    assert.equal(results.size, 510)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a read that hangs does not hold up a second caller', async () => {
  const { root, session } = setup()
  void session.poll({ find: () => new Promise<string>(() => {}) })
  session.retry()
  assert.equal(await session.poll({ find: async () => null }), false)
  rmSync(root, { recursive: true, force: true })
})
