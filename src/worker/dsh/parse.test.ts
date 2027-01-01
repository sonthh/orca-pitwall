import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import * as d from '../../../test/dsh'
import type { ParserEvent, ToolResult, ToolUse } from '../adapter'
import { DshLocator } from './files'
import { DshParser } from './parse'

function parse(lines: string[]) {
  const events: ParserEvent[] = []
  const uses: ToolUse[] = []
  const results = new Map<string, ToolResult>()
  const p = new DshParser((e) => events.push(e))
  p.onTool = (u) => uses.push(u)
  p.onResult = (id, r) => results.set(id, r)
  for (const l of lines) p.line(l)
  return { p, events, uses, results }
}

test('a DSH session gives its model, effort, window and turn, and no token numbers', () => {
  const { p, uses, results, events } = parse([
    d.session(0),
    d.requestContext(1),
    d.requestHeader(1),
    d.turnStart(2),
    d.userMessage(2, '<system-reminder>\nworkspace instructions…\n</system-reminder>'),
    d.userMessage(2, 'do steps 2 and 3'),
    d.toolCall(3, 'c1', 'bash', { command: 'ls -la' }),
    d.toolResult(4, 'c1'),
    d.toolCall(5, 'c2', 'read', { file_path: '/work/app/a.md' }),
    d.toolResult(6, 'c2'),
    d.toolCall(7, 'c3', 'write', { file_path: '/work/app/notes/b.md' }),
    d.toolResult(8, 'c3', true),
    d.turnEnd(9)
  ])
  assert.equal(p.model, 'deepseek-v4')
  assert.equal(p.effort, 'high')
  assert.equal(p.cwd, '/work/app')
  assert.equal(p.reportedWindow, 1_048_000)
  // DSH records no usage: nothing may claim to know how full the window is.
  assert.equal(p.usageKnown, false)
  assert.equal(p.ctxTokens, 0)
  assert.equal(p.requests, 0)
  assert.equal(p.turnView(), null)
  const t = p.lastTurn!
  assert.equal(t.startedAt, d.dshMs(2))
  assert.equal(t.endedAt, d.dshMs(9))
  assert.equal(t.prompt, 'do steps 2 and 3')
  assert.equal(t.tools, 3)
  assert.equal(t.edits, 1, 'reading a file is not an edit')
  assert.equal(t.errors, 1)
  assert.deepEqual(uses.map((u) => `${u.name}: ${u.summary}`), ['bash: ls -la', 'read: a.md', 'write: notes/b.md'])
  assert.equal(results.get('c3')!.isError, true)
  assert.equal(results.get('c1')!.isError, false)
  assert.deepEqual(events.map((e) => e.kind), ['prompt', 'edit', 'error', 'turn'])
  assert.equal(p.lastAt, d.dshMs(9))
})

test('a turn with no end is closed by the next one; unknown records are skipped', () => {
  const { p } = parse([d.turnStart(0), d.userMessage(1, 'one'), JSON.stringify({ type: 'something/new', time: d.dshMs(2), data: {} }), 'garbage', d.turnStart(10, 2), d.userMessage(11, 'two')])
  assert.equal(p.lastTurn!.prompt, 'one')
  assert.equal(p.lastTurn!.endedAt, d.dshMs(10))
  assert.equal(p.turnView()!.prompt, 'two')
  assert.equal(p.formatUnknown(), false)
  const unknown = new DshParser()
  for (let i = 0; i < 50; i++) unknown.line(JSON.stringify({ type: 'v9/record', time: 1, data: { i } }))
  assert.equal(unknown.formatUnknown(), true)
})

test('the locator finds a session under any workspace folder, compressed or plain', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pitwall-dsh-'))
  try {
    const a = 'bf6c74fd-eca4-4bae-ae4a-1164b685202f'
    const b = 'aaaaaaaa-eca4-4bae-ae4a-1164b685202f'
    mkdirSync(join(root, 'sessions', '--work-app--', a), { recursive: true })
    mkdirSync(join(root, 'sessions', '--work-api--', b), { recursive: true })
    writeFileSync(join(root, 'sessions', '--work-app--', a, 'session.v4.jsonl.zstd'), 'x')
    writeFileSync(join(root, 'sessions', '--work-api--', b, 'session.v4.jsonl'), '{}\n')
    const locator = new DshLocator(() => root)
    assert.equal(await locator.find(a), join(root, 'sessions', '--work-app--', a, 'session.v4.jsonl.zstd'))
    assert.equal(await locator.find(b), join(root, 'sessions', '--work-api--', b, 'session.v4.jsonl'))
    assert.equal(await locator.find('../../etc/passwd'), null)
    assert.equal(await locator.find('cccccccc-eca4-4bae-ae4a-1164b685202f'), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
