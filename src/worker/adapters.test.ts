// The worker end to end with agents other than Claude Code: Orca says which agents run, each adapter reads its own transcript.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca'
import * as c from '../../test/codex'
import * as d from '../../test/dsh'
import { strings } from '../shared/i18n'
import type { Snapshot } from '../shared/types'
import * as main from './index'
import { statusBarOf } from './index'

const CODEX = '01a25650-2ae8-7b30-8003-d42f106d680e'
const DSH = 'bf6c74fd-eca4-4bae-ae4a-1164b685202f'
const caps = ['agent:read', 'workspace:read', 'storage:own', 'settings:own']
const hooks = ['agent.tool.before', 'agent.tool.after']
const events = ['agent.status.changed', 'workspace.changed']
const iso = (at: number) => new Date(at).toISOString()

function homes() {
  const root = mkdtempSync(join(tmpdir(), 'pitwall-adapters-'))
  const codex = join(root, 'codex')
  const dsh = join(root, 'dsh')
  const claude = join(root, 'claude')
  mkdirSync(join(codex, 'sessions', '2026', '01', '01'), { recursive: true })
  mkdirSync(join(dsh, 'sessions', '--work-app--', DSH), { recursive: true })
  mkdirSync(join(claude, 'projects'), { recursive: true })
  return { root, codex, dsh, claude, rollout: join(codex, 'sessions', '2026', '01', '01', `rollout-2026-01-01T10-00-00-${CODEX}.jsonl`), dshFile: join(dsh, 'sessions', '--work-app--', DSH, 'session.v4.jsonl') }
}

async function mounted(settings: Record<string, JsonValue>, agents: unknown[], storage: Record<string, JsonValue> = {}) {
  const host = mockHost({
    capabilities: caps,
    settings,
    storage,
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'app', terminals: [{ id: 't1' }, { id: 't2' }, { id: 't3' }] },
      'agents.list': { agents },
      'statusBar.update': {}
    }
  })
  const worker = await mountWorker(main, { host, hooks, events })
  return { host, worker }
}

const agent = (terminalId: string, kind: string, sessionId: string | null, state = 'working') => ({ terminalId, title: kind, agent: kind, state, stateStartedAt: 1, sessionId })

test('a Codex agent: model, context against the window Codex reports, turn and tool calls; no cost', async () => {
  const h = homes()
  const recent = Date.now() - 2000
  writeFileSync(
    h.rollout,
    [
      c.meta(0),
      c.taskStarted(0),
      c.turnContext(0),
      c.userMessage(1, 'make the limiter faster'),
      c.command(2, 'exec-1', 'npm test'),
      c.tokens(3, { input: 47_000, cached: 40_000, output: 500 }, 47_500),
      // A call from a moment ago: it belongs in the tool call list.
      JSON.stringify({ timestamp: iso(recent), type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', id: 'exec-2', command: ['/bin/zsh', '-lc', 'npm run lint'], status: 'failed', exit_code: 1 }, started_at_ms: recent - 500, completed_at_ms: recent } })
    ].join('\n') + '\n'
  )
  // The Claude folder setting points somewhere else: Codex is looked for in its own folder.
  const { worker } = await mounted({ claudeConfigDir: h.claude, codexHome: h.codex }, [agent('t1', 'codex', CODEX)])
  const s = (await worker.request('pitwall.snapshot')) as Snapshot
  const a = s.agents[0]
  assert.equal(a.agentKind, 'codex')
  assert.equal(a.source, 'transcript')
  assert.equal(a.hasAdapter, true)
  assert.equal(a.model, 'gpt-6.2-sol')
  assert.equal(a.effort, 'medium')
  assert.equal(a.ctxTokens, 47_500)
  assert.equal(a.ctxWindow, 475_000)
  assert.equal(a.ctxBasis, 'agent')
  assert.equal(a.costUsd, null)
  assert.equal(a.turn!.prompt, 'make the limiter faster')
  assert.equal(a.turn!.tools, 2)
  assert.equal(a.turn!.errors, 1)
  assert.equal(a.turn!.costUsd, null)
  assert.deepEqual(a.subagents, [])
  assert.deepEqual(s.gate.map((g) => `${g.tool} ${g.summary} ${g.state} ${g.family}`), ['shell npm run lint error shell'])
  assert.ok(s.log.some((l) => l.kind === 'error' && l.text.includes('npm run lint')))
  assert.equal(statusBarOf(s, true).text, '1 working · ctx 10%')
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('the Context window setting is for Claude Code: a window the agent reports is not overridden', async () => {
  const h = homes()
  writeFileSync(h.rollout, [c.taskStarted(0, 258_400), c.turnContext(0), c.tokens(1, { input: 25_000, output: 840 }, 25_840, 258_400)].join('\n') + '\n')
  const { worker } = await mounted({ codexHome: h.codex, contextWindow: '1000000' }, [agent('t1', 'codex', CODEX)])
  const a = ((await worker.request('pitwall.snapshot')) as Snapshot).agents[0]
  assert.equal(a.ctxWindow, 258_400)
  assert.equal(a.ctxBasis, 'agent')
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('a DSH agent: model and turn, and no context gauge because DSH records no token usage', async () => {
  const h = homes()
  writeFileSync(h.dshFile, [d.session(0), d.requestContext(1), d.requestHeader(1), d.turnStart(2), d.userMessage(2, 'tidy the docs'), d.toolCall(3, 'c1', 'write', { file_path: '/work/app/README.md' }), d.toolResult(4, 'c1')].join('\n') + '\n')
  const { worker } = await mounted({ dshHome: h.dsh }, [agent('t1', 'dsh', DSH)])
  const s = (await worker.request('pitwall.snapshot')) as Snapshot
  const a = s.agents[0]
  assert.equal(a.source, 'transcript')
  assert.equal(a.model, 'deepseek-v4')
  assert.equal(a.effort, 'high')
  assert.equal(a.ctxWindow, 0)
  assert.equal(a.ctxTokens, 0)
  assert.equal(a.costUsd, null)
  assert.equal(a.turn!.prompt, 'tidy the docs')
  assert.equal(a.turn!.edits, 1)
  assert.equal(statusBarOf(s, true).text, '1 working')
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('agents side by side: each read by its own adapter, and one without an adapter still gets a card', async () => {
  const h = homes()
  writeFileSync(h.rollout, [c.taskStarted(0), c.turnContext(0), c.userMessage(1, 'codex task')].join('\n') + '\n')
  writeFileSync(h.dshFile, [d.requestContext(0), d.turnStart(1), d.userMessage(1, 'dsh task')].join('\n') + '\n')
  const { worker } = await mounted({ claudeConfigDir: h.claude, codexHome: h.codex, dshHome: h.dsh }, [
    agent('t1', 'codex', CODEX),
    agent('t2', 'dsh', DSH),
    agent('t3', 'gemini', 'cccccccc-1111-2222-3333-444444444444'),
    // A Codex session whose rollout is not on this machine (another host, another CODEX_HOME).
    agent('t4', 'codex', 'dddddddd-1111-2222-3333-444444444444', 'done')
  ])
  const s = (await worker.request('pitwall.snapshot')) as Snapshot
  const by = new Map(s.agents.map((a) => [a.agentKind + ':' + a.state, a]))
  assert.equal(by.get('codex:working')!.turn!.prompt, 'codex task')
  assert.equal(by.get('dsh:working')!.turn!.prompt, 'dsh task')
  const gemini = by.get('gemini:working')!
  assert.equal(gemini.source, 'orca-only')
  assert.equal(gemini.hasAdapter, false)
  const missing = by.get('codex:done')!
  assert.equal(missing.source, 'orca-only')
  assert.equal(missing.hasAdapter, true)
  // Hooks work for any agent, adapter or not.
  await worker.hooks.fire('agent.tool.before', { agent: 'gemini', workspaceId: 'w1', terminalId: 't3', tool: 'shell', input: { command: 'ls' }, callId: 'g1' })
  const after = (await worker.request('pitwall.snapshot')) as Snapshot
  assert.equal(after.gate.find((g) => g.id === 'g1')!.agentKey, gemini.key)
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('a working agent whose transcript has not grown for minutes is quiet; a fresh one and an idle one are not', async () => {
  const h = homes()
  writeFileSync(h.rollout, [c.taskStarted(0), c.turnContext(0), c.userMessage(1, 'long job')].join('\n') + '\n')
  const old = new Date(Date.now() - 10 * 60_000)
  utimesSync(h.rollout, old, old)
  writeFileSync(h.dshFile, [d.requestContext(0), d.turnStart(1), d.userMessage(1, 'fresh job')].join('\n') + '\n')
  const { worker } = await mounted({ codexHome: h.codex, dshHome: h.dsh }, [agent('t1', 'codex', CODEX), agent('t2', 'dsh', DSH)])
  let s = (await worker.request('pitwall.snapshot')) as Snapshot
  const codex = s.agents.find((a) => a.agentKind === 'codex')!
  assert.ok(codex.quietSince && Math.abs(codex.quietSince - old.getTime()) < 2000)
  assert.equal(s.agents.find((a) => a.agentKind === 'dsh')!.quietSince, null)
  await worker.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p', terminalId: 't1', state: 'done', receivedAt: Date.now(), sessionId: CODEX })
  s = (await worker.request('pitwall.snapshot')) as Snapshot
  assert.equal(s.agents.find((a) => a.agentKind === 'codex')!.quietSince, null)
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('language: the setting travels in the snapshot, and the status bar follows it or the language the panel reports', async () => {
  const h = homes()
  writeFileSync(h.rollout, [c.taskStarted(0), c.turnContext(0), c.tokens(1, { input: 47_000, output: 500 }, 47_500)].join('\n') + '\n')
  const { worker, host } = await mounted({ codexHome: h.codex, language: 'zh-CN' }, [agent('t1', 'codex', CODEX)])
  const s = (await worker.request('pitwall.snapshot')) as Snapshot
  assert.equal(s.language, 'zh-CN')
  assert.equal(((await worker.request('pitwall.setDemo', { on: true })) as Snapshot).language, 'zh-CN', 'demo mode too')
  await worker.request('pitwall.setDemo', { on: false })
  assert.equal(s.note, null)
  // The status bar is written when a snapshot is posted; clearing the lists posts one.
  await worker.request('pitwall.reset')
  const bar = () => host.calls.filter((x) => x.method === 'statusBar.update').map((x) => (x.params as { text: string }).text)
  assert.equal(bar().at(-1), '1 个运行中 · 上下文 10%')
  assert.equal(statusBarOf(s, true, strings('zh-CN')).tooltip.split('\n').at(-1), '点击切换 Pitwall 侧边栏')
  await worker.deactivate()

  // Auto: English until a panel says Orca runs in Chinese; remembered for the next start.
  const second = await mounted({ codexHome: h.codex }, [agent('t1', 'codex', CODEX)])
  assert.equal(((await second.worker.request('pitwall.snapshot')) as Snapshot).language, 'auto')
  await second.worker.request('pitwall.reset')
  assert.deepEqual(await second.worker.request('pitwall.locale', { locale: 'zh-CN' }), { ok: true })
  const texts = second.host.calls.filter((x) => x.method === 'statusBar.update').map((x) => (x.params as { text: string }).text)
  assert.equal(texts[0], '1 working · ctx 10%')
  assert.equal(texts.at(-1), '1 个运行中 · 上下文 10%')
  assert.equal(second.host.data().storage.appLocale, 'zh-CN')
  await second.worker.deactivate()

  const third = await mounted({ codexHome: h.codex }, [], { appLocale: 'zh-CN' })
  const empty = (await third.worker.request('pitwall.snapshot')) as Snapshot
  assert.equal(empty.note, 'noAgents')
  await third.worker.request('pitwall.reset')
  assert.equal(third.host.calls.filter((x) => x.method === 'statusBar.update').map((x) => (x.params as { text: string }).text).at(-1), '没有 Agent')
  assert.deepEqual(third.worker.refusals, [])
  await third.worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('an agent in an Orca chat shows in All and This, though Orca gives it no terminal and no session', async () => {
  const h = homes()
  // As Orca 1.4.329 reports it: the workspace is inactive with no terminal, the agent has neither id.
  const chat = { terminalId: null, title: null, agent: 'claude', state: 'working', stateStartedAt: 1, sessionId: null }
  const idle = (id: string) => ({ id, kind: 'folder', name: 'ws-' + id, path: '/work/' + id, branch: null, hostId: null, status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null } })
  const workspaces = Array.from({ length: 30 }, (_, i) => idle('w' + i))
  const asked: string[] = []
  const host = mockHost({
    capabilities: caps,
    settings: { claudeConfigDir: h.claude, scope: 'all' },
    results: {
      'workspace.readContext': { workspaceId: 'w20', branch: '', displayName: 'ws-w20', terminals: [] },
      'workspace.list': { workspaces, truncated: false },
      'agents.list': (params: unknown) => {
        const id = (params as { workspaceId?: string } | undefined)?.workspaceId
        if (id) asked.push(id)
        return { agents: id === 'w20' ? [chat, { ...chat, state: 'done' }] : [] }
      },
      'terminal.list': { terminals: [], truncated: false },
      'statusBar.update': {}
    }
  })
  const worker = await mountWorker(main, { host, hooks, events })
  const check = (s: Snapshot, when: string) => {
    assert.deepEqual(s.agents.map((a) => `${a.workspaceName} ${a.state} ${a.noSession} ${a.canFocus}`), ['ws-w20 working true false', 'ws-w20 done true false'], when)
  }
  check((await worker.request('pitwall.snapshot')) as Snapshot, 'first look')
  for (let i = 0; i < 4; i++) {
    asked.length = 0
    check((await worker.request('pitwall.setScope', { scope: 'all' })) as Snapshot, `refresh ${i}`)
    // Orca's own events can queue a second refresh: nine per refresh, the known chat in each.
    assert.ok(asked.length <= 9 * asked.filter((id) => id === 'w20').length, asked.join(' '))
    assert.ok(asked.includes('w20'))
  }
  check((await worker.request('pitwall.setScope', { scope: 'focused' })) as Snapshot, 'focused')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('a transcript written only once the agent starts working is found then, not after the backoff', async () => {
  const h = homes()
  const { worker } = await mounted({ codexHome: h.codex }, [agent('t1', 'codex', CODEX, 'done')])
  assert.equal(((await worker.request('pitwall.snapshot')) as Snapshot).agents[0].source, 'orca-only')
  writeFileSync(h.rollout, [c.taskStarted(0), c.turnContext(0), c.userMessage(1, 'first prompt')].join('\n') + '\n')
  await worker.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p', terminalId: 't1', state: 'working', receivedAt: Date.now(), sessionId: CODEX })
  const s = (await worker.request('pitwall.setScope', { scope: 'focused' })) as Snapshot
  assert.equal(s.agents[0].lastTurn?.prompt ?? s.agents[0].turn?.prompt, 'first prompt')
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('an Antigravity agent is read from its brain folder, with no invented context gauge', async () => {
  const h = homes()
  const id = 'eeeeeeee-1111-2222-3333-444444444444'
  const logs = join(h.root, 'agy', 'brain', id, '.system_generated', 'logs')
  mkdirSync(logs, { recursive: true })
  const at = iso(c.codexMs(0))
  writeFileSync(
    join(logs, 'transcript.jsonl'),
    [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: at, content: '<USER_REQUEST>tidy up</USER_REQUEST>' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: at, model: 'gemini-3-pro', tool_calls: [{ name: 'run_command', args: { CommandLine: 'ls' } }] }
    ].map((r) => JSON.stringify(r)).join('\n') + '\n'
  )
  const { worker } = await mounted({ antigravityHome: join(h.root, 'agy') }, [agent('t1', 'antigravity', id)])
  const a = ((await worker.request('pitwall.snapshot')) as Snapshot).agents[0]
  assert.equal(a.source, 'transcript')
  assert.equal(a.model, 'gemini-3-pro')
  assert.equal(a.turn!.prompt, 'tidy up')
  assert.equal(a.turn!.tools, 1)
  assert.equal(a.ctxWindow, 0)
  assert.equal(a.costUsd, null)
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('a Codex session that never names its window gets no gauge, not a window from the Claude table', async () => {
  const h = homes()
  writeFileSync(h.rollout, [c.turnContext(0), c.tokens(1, { input: 1000, output: 10 }, 1010, 0)].join('\n') + '\n')
  const { worker } = await mounted({ codexHome: h.codex }, [agent('t1', 'codex', CODEX)])
  const a = ((await worker.request('pitwall.snapshot')) as Snapshot).agents[0]
  assert.equal(a.model, 'gpt-6.2-sol')
  assert.equal(a.ctxWindow, 0)
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('work that just began is not quiet, however long the agent was idle or waiting before', async () => {
  const h = homes()
  writeFileSync(h.rollout, [c.taskStarted(0), c.turnContext(0), c.userMessage(1, 'job')].join('\n') + '\n')
  const old = new Date(Date.now() - 60 * 60_000)
  utimesSync(h.rollout, old, old)
  const { worker } = await mounted({ codexHome: h.codex }, [{ ...agent('t1', 'codex', CODEX), stateStartedAt: Date.now() - 2000 }])
  assert.equal(((await worker.request('pitwall.snapshot')) as Snapshot).agents[0].quietSince, null)
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})

test('a workspace that does not answer keeps its own agents, and only those', async () => {
  const h = homes()
  let down = ''
  let agentsInLive = [agent('t1', 'gemini', 'aaaaaaaa-1111-2222-3333-444444444444'), agent('t2', 'gemini', 'bbbbbbbb-1111-2222-3333-444444444444')]
  const ws = (id: string, terminalCount: number) => ({ id, kind: 'folder', name: id, path: '/work/' + id, branch: null, hostId: null, status: { state: 'inactive', unread: false, terminalCount, lastActivityAt: null } })
  const host = mockHost({
    capabilities: caps,
    settings: { scope: 'all' },
    results: {
      'workspace.list': { workspaces: [ws('live', 2), ws('chat', 0), ...Array.from({ length: 40 }, (_, i) => ws('idle' + i, 0))], truncated: false },
      'agents.list': (params: unknown) => {
        const id = (params as { workspaceId?: string } | undefined)?.workspaceId
        if (id && id === down) throw new Error('unavailable')
        return { agents: id === 'live' ? agentsInLive : id === 'chat' ? [{ terminalId: null, title: null, agent: 'claude', state: 'done', stateStartedAt: 1, sessionId: null }] : [] }
      },
      'terminal.list': () => {
        // Titles only: failing must not keep ended agents on the board.
        throw new Error('unavailable')
      },
      'statusBar.update': {}
    }
  })
  const worker = await mountWorker(main, { host, hooks, events })
  const names = (s: Snapshot) => s.agents.map((a) => a.workspaceName).sort()
  assert.deepEqual(names((await worker.request('pitwall.snapshot')) as Snapshot), ['chat', 'live', 'live'])
  down = 'chat'
  agentsInLive = agentsInLive.slice(0, 1)
  assert.deepEqual(names((await worker.request('pitwall.setScope', { scope: 'all' })) as Snapshot), ['chat', 'live'], 'the ended agent goes, the silent chat stays')
  down = ''
  for (let i = 0; i < 3; i++) assert.deepEqual(names((await worker.request('pitwall.setScope', { scope: 'all' })) as Snapshot), ['chat', 'live'])
  await worker.deactivate()
  rmSync(h.root, { recursive: true })
})
