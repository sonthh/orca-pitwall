import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { codexDir, RolloutLocator } from './files'

const ID = '01a25650-2ae8-7b30-8003-d42f106d680e'

test('finds a rollout under sessions/<year>/<month>/<day>, newest day first', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pitwall-codex-'))
  try {
    const day = join(root, 'sessions', '2026', '12', '08')
    mkdirSync(day, { recursive: true })
    mkdirSync(join(root, 'sessions', '2026', '11', '30'), { recursive: true })
    mkdirSync(join(root, 'sessions', 'archived'), { recursive: true })
    writeFileSync(join(day, `rollout-2026-12-08T23-40-24-${ID}.jsonl`), '{}\n')
    writeFileSync(join(day, `notes-${ID}.jsonl`), '{}\n')
    const locator = new RolloutLocator(() => root)
    assert.equal(await locator.find(ID), join(day, `rollout-2026-12-08T23-40-24-${ID}.jsonl`))
    assert.equal(await locator.find('01a25650-0000-0000-0000-000000000000'), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('an id that cannot be a file name is refused without touching the disk', async () => {
  const locator = new RolloutLocator(() => '/nonexistent')
  assert.equal(await locator.find('../../etc/passwd'), null)
  assert.equal(await locator.find('a/b'), null)
  assert.equal(await locator.find('short'), null)
})

test('a session that appears later is found, and a changed folder drops the old hit', async () => {
  const a = mkdtempSync(join(tmpdir(), 'pitwall-codex-a-'))
  const b = mkdtempSync(join(tmpdir(), 'pitwall-codex-b-'))
  try {
    let root = a
    const locator = new RolloutLocator(() => root)
    assert.equal(await locator.find(ID), null)
    const day = join(a, 'sessions', '2026', '12', '09')
    mkdirSync(day, { recursive: true })
    writeFileSync(join(day, `rollout-2026-12-09T01-00-00-${ID}.jsonl`), '{}\n')
    locator.reset()
    assert.ok(await locator.find(ID))
    root = b
    locator.reset()
    assert.equal(await locator.find(ID), null)
  } finally {
    rmSync(a, { recursive: true, force: true })
    rmSync(b, { recursive: true, force: true })
  }
})

test('the Codex folder: the setting, else CODEX_HOME, else ~/.codex; never the Claude folder', () => {
  const before = process.env.CODEX_HOME
  try {
    process.env.CODEX_HOME = '/opt/codex-home/'
    assert.equal(codexDir(''), '/opt/codex-home')
    assert.equal(codexDir('  /srv/codex  '), '/srv/codex')
    assert.equal(codexDir('~/alt-codex'), join(homedir(), 'alt-codex'))
    delete process.env.CODEX_HOME
    assert.equal(codexDir(undefined), join(homedir(), '.codex'))
  } finally {
    if (before === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = before
  }
})
