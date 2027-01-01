import { assert, test } from 'orca/testing'
import * as c from '../../../test/codex'
import type { ParserEvent, ToolResult, ToolUse } from '../adapter'
import { CodexParser } from './parse'

function parse(lines: string[]) {
  const events: ParserEvent[] = []
  const uses: ToolUse[] = []
  const results = new Map<string, ToolResult>()
  const p = new CodexParser((e) => events.push(e))
  p.onTool = (u) => uses.push(u)
  p.onResult = (id, r) => results.set(id, r)
  for (const l of lines) p.line(l)
  return { p, events, uses, results }
}

test('a Codex session gives its model, effort, context, window and turn', () => {
  const { p, events } = parse([
    c.meta(0),
    c.taskStarted(0),
    c.turnContext(0),
    c.userMessage(1, 'make the limiter faster'),
    c.tokens(3, { input: 40_000, cached: 30_000, output: 200 }, 40_200),
    c.command(4, 'exec-1', 'npm test'),
    c.tokens(6, { input: 41_000, cached: 40_000, output: 300 }, 81_500)
  ])
  assert.equal(p.model, 'gpt-6.2-sol')
  assert.equal(p.effort, 'medium')
  assert.equal(p.cwd, '/work/app')
  assert.equal(p.reportedWindow, 475_000)
  assert.equal(p.usageKnown, true)
  assert.equal(p.requests, 2)
  assert.equal(p.ctxTokens, 41_300)
  assert.equal(p.outTokens, 500)
  assert.equal(Math.round(p.cacheHitPct()!), 98)
  const t = p.turnView()!
  assert.equal(t.startedAt, c.codexMs(0))
  assert.equal(t.endedAt, null)
  assert.equal(t.prompt, 'make the limiter faster')
  assert.equal(t.tools, 1)
  assert.deepEqual(events.filter((e) => e.kind === 'prompt').map((e) => e.text), ['make the limiter faster'])
  assert.equal(p.formatUnknown(), false)
})

test('a repeated token_count and one with no usage are not new requests', () => {
  const { p } = parse([
    c.taskStarted(0),
    c.rateLimits(1),
    c.tokens(2, { input: 10_000, output: 100 }, 10_100),
    c.taskComplete(3),
    c.taskStarted(10),
    // Codex repeats the last count when the next turn starts.
    c.tokens(10, { input: 10_000, output: 100 }, 10_100),
    c.tokens(12, { input: 10_500, output: 50 }, 20_650)
  ])
  assert.equal(p.requests, 2)
  assert.equal(p.outTokens, 150)
  assert.equal(p.ctxTokens, 10_550)
})

test('before the first request there is no usage, so no gauge', () => {
  const { p } = parse([c.meta(0), c.taskStarted(0), c.turnContext(0), c.userMessage(1, 'hello')])
  assert.equal(p.usageKnown, false)
  assert.equal(p.reportedWindow, 475_000)
})

test('tool items count once each, with edits and errors, and feed the tool call list', () => {
  const { p, uses, results, events } = parse([
    c.meta(0),
    c.taskStarted(0),
    c.userMessage(1, 'ship it'),
    // One model call runs two commands: the items are what ran.
    c.customCall(2, 'call_1', 'exec', 'await Promise.all([tools.exec_command({cmd:"npm test"}), tools.exec_command({cmd:"npm run lint"})])'),
    c.command(3, 'exec-1', 'npm test'),
    c.command(3, 'exec-2', 'npm run lint --token=abc123secret', 2),
    c.customOutput(4, 'call_1'),
    c.customCall(5, 'call_2', 'exec', 'await tools.apply_patch("…")'),
    c.fileChange(6, 'exec-3', ['/work/app/src/limiter.ts', '/work/app/src/limiter.test.ts']),
    c.customOutput(7, 'call_2'),
    c.mcpCall(8, 'mcp-1', 'browser', 'open', true),
    c.webSearch(9, 'ws-1', 'sliding window rate limiter'),
    c.agentMessage(10, 'done'),
    c.taskComplete(11)
  ])
  assert.equal(p.turnView(), null)
  const t = p.lastTurn!
  assert.equal(t.tools, 5)
  assert.equal(t.edits, 2)
  assert.equal(t.errors, 2)
  assert.equal(t.endedAt, c.codexMs(11))
  assert.deepEqual(uses.map((u) => u.name), ['shell', 'shell', 'apply_patch', 'mcp__browser__open', 'web_search'])
  assert.equal(uses[0].summary, 'npm test')
  assert.ok(!uses[1].summary.includes('abc123secret'), 'summaries are masked')
  assert.equal(uses[2].summary, 'src/limiter.ts +1 more')
  assert.equal(uses[4].summary, 'sliding window rate limiter')
  assert.equal(results.get('exec-1')!.isError, false)
  assert.equal(results.get('exec-2')!.isError, true)
  assert.equal(results.get('mcp-1')!.isError, true)
  assert.deepEqual(events.map((e) => e.kind), ['prompt', 'error', 'edit', 'error', 'turn'])
})

test('older Codex with no tool items: the model calls are counted, once their output arrives', () => {
  const { p, uses, results } = parse([
    c.meta(0),
    c.taskStarted(0, 258_400),
    c.userMessage(1, 'what changed?'),
    c.functionCall(2, 'call_a', 'exec_command', { cmd: 'git status --short', workdir: '/work/app' }),
    c.functionOutput(3, 'call_a'),
    c.functionCall(4, 'call_b', 'exec_command', { cmd: 'npm test' }),
    c.functionOutput(5, 'call_b', 1),
    c.customCall(6, 'call_c', 'apply_patch', '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** Add File: src/b.ts\n+z\n*** End Patch'),
    c.customOutput(7, 'call_c', 'Success'),
    // Still running: no output yet, so not counted yet.
    c.functionCall(8, 'call_d', 'exec_command', { cmd: 'sleep 100' })
  ])
  const t = p.turnView()!
  assert.equal(t.tools, 3)
  assert.equal(t.edits, 2)
  assert.equal(t.errors, 1)
  assert.deepEqual(uses.map((u) => `${u.name}: ${u.summary}`), ['exec_command: git status --short', 'exec_command: npm test', 'apply_patch: src/a.ts +1 more'])
  assert.equal(results.get('call_b')!.isError, true)
  assert.equal(results.get('call_a')!.isError, false)
})

test('a turn ends on task_complete, on turn_aborted, or where the next one starts', () => {
  const { p } = parse([c.taskStarted(0), c.userMessage(1, 'one'), c.taskStarted(20), c.userMessage(21, 'two')])
  assert.equal(p.lastTurn!.prompt, 'one')
  assert.equal(p.lastTurn!.endedAt, c.codexMs(20))
  assert.equal(p.turnView()!.prompt, 'two')
  p.line(JSON.stringify({ timestamp: new Date(c.codexMs(30)).toISOString(), type: 'event_msg', payload: { type: 'turn_aborted', reason: 'interrupted' } }))
  assert.equal(p.turnView(), null)
  assert.equal(p.lastTurn!.prompt, 'two')
})

test('text Codex injects for the model is not shown as the prompt; compaction is counted once', () => {
  const at = new Date(c.codexMs(5)).toISOString()
  const { p } = parse([
    c.taskStarted(0),
    c.userMessage(1, '<environment_context>\n  <cwd>/work/app</cwd>\n</environment_context>'),
    c.userMessage(2, 'fix the flaky test  \n with password=hunter2'),
    JSON.stringify({ timestamp: at, type: 'compacted', payload: { message: 'summary' } }),
    JSON.stringify({ timestamp: at, type: 'event_msg', payload: { type: 'context_compacted' } })
  ])
  assert.equal(p.turnView()!.prompt, 'fix the flaky test with password=***')
  assert.equal(p.compactions, 1)
})

test('rows it does not know are skipped, and a transcript of only those says so', () => {
  const p = new CodexParser()
  p.line('')
  p.line('not json')
  p.line('[1,2]')
  for (let i = 0; i < 50; i++) p.line(JSON.stringify({ timestamp: '2026-01-01T10:00:00Z', type: 'something_new', payload: { i } }))
  assert.equal(p.formatUnknown(), true)
  assert.equal(p.requests, 0)
  const ok = new CodexParser()
  for (let i = 0; i < 50; i++) ok.line(JSON.stringify({ timestamp: '2026-01-01T10:00:00Z', type: 'world_state', payload: { i } }))
  ok.line(c.turnContext(0))
  assert.equal(ok.formatUnknown(), false)
})
