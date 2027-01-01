import { assert, test } from 'orca/testing'
import type { ParserEvent, ToolResult, ToolUse } from '../adapter'
import { AntigravityParser } from './parse'

const T0 = Date.parse('2026-01-01T10:00:00Z')
const row = (s: number, step_index: number, type: string, more: Record<string, unknown> = {}) =>
  JSON.stringify({ step_index, source: type === 'USER_INPUT' ? 'USER_EXPLICIT' : 'MODEL', type, status: 'DONE', created_at: new Date(T0 + s * 1000).toISOString(), ...more })

function parse(lines: string[]) {
  const events: ParserEvent[] = []
  const uses: ToolUse[] = []
  const results = new Map<string, ToolResult>()
  const p = new AntigravityParser((e) => events.push(e))
  p.onTool = (u) => uses.push(u)
  p.onResult = (id, r) => results.set(id, r)
  for (const l of lines) p.line(l)
  return { p, events, uses, results }
}

test('an Antigravity session gives its model, prompt, tool calls with outcomes, and turn', () => {
  const { p, uses, results, events } = parse([
    row(0, 0, 'USER_INPUT', { content: '<USER_REQUEST>\nfix the limiter token=abc123secret\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>' }),
    row(1, 1, 'PLANNER_RESPONSE', {
      model: 'gemini-3-pro',
      tool_calls: [
        { name: 'run_command', args: { CommandLine: '"npm test"' } },
        { name: 'replace_file_content', args: { TargetFile: '"/work/app/src/limiter.ts"' } }
      ]
    }),
    row(2, 2, 'GENERIC', { status: 'RUNNING' }),
    row(3, 2, 'GENERIC', { status: 'ERROR' }),
    row(3, 3, 'GENERIC'),
    row(5, 4, 'PLANNER_RESPONSE', { content: 'Done.' })
  ])
  assert.equal(p.model, 'gemini-3-pro')
  assert.equal(p.usageKnown, false)
  assert.equal(p.turnView(), null)
  const t = p.lastTurn!
  assert.equal(t.prompt, 'fix the limiter token=***')
  assert.deepEqual([t.tools, t.edits, t.errors], [2, 1, 1])
  assert.equal(t.endedAt! - t.startedAt, 5000)
  assert.deepEqual(uses.map((u) => `${u.name}: ${u.summary}`), ['run_command: npm test', 'replace_file_content: …/src/limiter.ts'])
  assert.deepEqual([...results.values()].map((r) => r.isError), [true, false])
  assert.deepEqual(events.map((e) => e.kind), ['prompt', 'edit', 'error', 'turn'])
})

test('a step written again counts once; a running answer keeps the turn open', () => {
  const call = { tool_calls: [{ name: 'view_file', args: { AbsolutePath: '/work/a.ts' } }] }
  const { p, uses } = parse([
    row(0, 0, 'USER_INPUT', { content: 'look' }),
    row(1, 1, 'PLANNER_RESPONSE', { ...call, status: 'RUNNING' }),
    row(2, 1, 'PLANNER_RESPONSE', call),
    row(3, 3, 'PLANNER_RESPONSE', { status: 'RUNNING', content: 'So' })
  ])
  assert.equal(uses.length, 1)
  assert.equal(p.turnView()!.tools, 1)
})

test('system messages and unknown rows are skipped, and only those means an unknown format', () => {
  const { p } = parse([row(0, 0, 'USER_INPUT', { content: 'go' }), row(1, 1, 'SYSTEM_MESSAGE', { content: 'notice' }), 'junk', row(2, 2, 'USER_INPUT', { source: 'SYSTEM', content: 'not the person' })])
  assert.equal(p.turnView()!.prompt, 'go')
  const unknown = new AntigravityParser()
  for (let i = 0; i < 50; i++) unknown.line(row(i, i, 'SOMETHING_NEW'))
  assert.equal(unknown.formatUnknown(), true)
})

test('two sessions at the same step give their calls different ids', () => {
  const ids = ['session-a', 'session-b'].map((scope) => {
    let id = ''
    const p = new AntigravityParser(() => {}, scope)
    p.onTool = (u) => (id = u.id)
    p.line(row(1, 1, 'PLANNER_RESPONSE', { tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }] }))
    return id
  })
  assert.notEqual(ids[0], ids[1])
})
