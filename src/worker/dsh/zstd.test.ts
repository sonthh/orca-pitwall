import * as zlib from 'node:zlib'
import { assert, test } from 'orca/testing'
import { decodeFrames, frameLength, ZSTD_SUPPORTED } from './zstd'

const compress = (zlib as { zstdCompressSync?: (b: Uint8Array, o?: unknown) => Buffer }).zstdCompressSync
const frame = (text: string, options?: unknown) => compress!(Buffer.from(text, 'utf8'), options)

test('every frame is decoded, not only the first', () => {
  if (!ZSTD_SUPPORTED || !compress) return
  const a = frame('{"type":"session","time":1}\n')
  const b = frame('{"type":"turn/start","time":2}\n')
  // Long and repetitive, so the frame holds a compressed block rather than a raw one.
  const c = frame('{"type":"tool/call","time":3}\n'.repeat(400))
  const file = Buffer.concat([a, b, c])
  assert.equal(frameLength(file, 0), a.length)
  assert.equal(frameLength(file, a.length), b.length)
  assert.equal(frameLength(file, a.length + b.length), c.length)
  const got = decodeFrames(file)
  assert.equal(got.frames, 3)
  assert.equal(got.consumed, file.length)
  assert.equal(got.bad, false)
  assert.equal(got.data.toString('utf8').split('\n').length, 403)
})

test('a frame with a checksum is measured to its end', () => {
  if (!ZSTD_SUPPORTED || !compress) return
  const params = (zlib.constants as Record<string, number>).ZSTD_c_checksumFlag
  if (params === undefined) return
  const a = frame('{"type":"session","time":1}\n', { params: { [params]: 1 } })
  const b = frame('{"type":"turn/end","time":2}\n')
  assert.equal(frameLength(Buffer.concat([a, b]), 0), a.length)
  assert.equal(decodeFrames(Buffer.concat([a, b])).frames, 2)
})

test('a frame still being written is left for the next read', () => {
  if (!ZSTD_SUPPORTED || !compress) return
  const whole = frame('{"type":"user/message","time":3}\n')
  for (const cut of [1, 3, 5, 8, whole.length - 1]) {
    const got = decodeFrames(Buffer.concat([whole, whole.subarray(0, cut)]))
    assert.equal(got.frames, 1, `cut at ${cut}`)
    assert.equal(got.consumed, whole.length)
    assert.equal(got.bad, false)
  }
})

test('a skippable frame is stepped over', () => {
  if (!ZSTD_SUPPORTED || !compress) return
  const skip = Buffer.from([0x50, 0x2a, 0x4d, 0x18, 3, 0, 0, 0, 1, 2, 3])
  const a = frame('{"type":"session","time":1}\n')
  const got = decodeFrames(Buffer.concat([skip, a]))
  assert.equal(got.frames, 1)
  assert.equal(got.consumed, skip.length + a.length)
})

test('bytes that are not a frame are reported, not decoded', () => {
  const junk = Buffer.from('not zstd at all, just text\n', 'utf8')
  assert.equal(frameLength(junk, 0), -1)
  const got = decodeFrames(junk)
  assert.equal(got.frames, 0)
  assert.equal(got.consumed, 0)
  assert.equal(got.bad, ZSTD_SUPPORTED)
  assert.equal(decodeFrames(Buffer.alloc(0)).bad, false)
})
