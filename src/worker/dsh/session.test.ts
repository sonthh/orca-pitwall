import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as zlib from 'node:zlib'
import { assert, test } from 'orca/testing'
import * as d from '../../../test/dsh'
import type { ReaderSinks } from '../adapter'
import { DshLocator } from './files'
import { DshSession } from './session'
import { ZSTD_SUPPORTED } from './zstd'

const ID = 'bf6c74fd-eca4-4bae-ae4a-1164b685202f'
const compress = (zlib as { zstdCompressSync?: (b: Uint8Array) => Buffer }).zstdCompressSync
const frame = (lines: string[]) => compress!(Buffer.from(lines.join('\n') + '\n', 'utf8'))
const sinks: ReaderSinks = { tool() {}, result() {}, event() {}, reset() {} }

function setup(name: string) {
  const root = mkdtempSync(join(tmpdir(), 'pitwall-dsh-'))
  const dir = join(root, 'sessions', '--work-app--', ID)
  mkdirSync(dir, { recursive: true })
  return { root, file: join(dir, name), locator: new DshLocator(() => root), session: new DshSession(ID, 's:' + ID, sinks) }
}

test('a compressed session is read frame by frame as it grows, each frame once', async () => {
  if (!ZSTD_SUPPORTED || !compress) return
  const { root, file, locator, session } = setup('session.v4.jsonl.zstd')
  try {
    writeFileSync(file, Buffer.concat([frame([d.session(0), d.requestContext(1)]), frame([d.turnStart(2), d.userMessage(2, 'first task')])]))
    assert.equal(await session.poll(locator), true)
    assert.equal(session.found, true)
    assert.equal(session.loading, false)
    assert.equal(session.parser.model, 'deepseek-v4')
    assert.equal(session.parser.turnView()!.prompt, 'first task')
    assert.equal(await session.poll(locator), false)

    // The next frame arrives in two writes: nothing is read until it is whole.
    const next = frame([d.toolCall(3, 'c1', 'bash', { command: 'ls' }), d.toolResult(4, 'c1'), d.turnEnd(5)])
    appendFileSync(file, next.subarray(0, 10))
    await session.poll(locator)
    assert.equal(session.parser.turnView()!.tools, 0)
    assert.equal(session.loading, false)
    appendFileSync(file, next.subarray(10))
    assert.equal(await session.poll(locator), true)
    assert.equal(session.parser.turnView(), null)
    assert.equal(session.parser.lastTurn!.tools, 1)
    assert.equal(session.undecodable, false)
    assert.ok(session.lastActivity() >= d.dshMs(5))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a plain session file is read line by line, and a rewritten one starts over', async () => {
  const { root, file, locator, session } = setup('session.v4.jsonl')
  try {
    writeFileSync(file, [d.session(0), d.turnStart(1), d.userMessage(1, 'a long first prompt to make the file longer'), d.toolCall(2, 'c1', 'bash', { command: 'ls' })].join('\n') + '\n')
    await session.poll(locator)
    assert.equal(session.parser.turnView()!.tools, 1)
    writeFileSync(file, [d.session(0), d.turnStart(1), d.userMessage(1, 'again')].join('\n') + '\n')
    assert.equal(await session.poll(locator), true)
    assert.equal(session.parser.turnView()!.tools, 0)
    assert.equal(session.parser.turnView()!.prompt, 'again')
    rmSync(file)
    assert.equal(await session.poll(locator), true)
    assert.equal(session.found, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a .zstd file that is not zstd is reported as undecodable, with no numbers', async () => {
  const { root, file, locator, session } = setup('session.v4.jsonl.zstd')
  try {
    writeFileSync(file, 'this is not a zstd frame, whatever the name says\n')
    assert.equal(await session.poll(locator), true)
    assert.equal(session.undecodable, true)
    assert.equal(session.found, false)
    assert.equal(session.loading, false)
    assert.equal(await session.poll(locator), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
