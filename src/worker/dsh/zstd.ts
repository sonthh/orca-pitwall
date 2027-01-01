// zstd frames, read one at a time.
// A DeepSeek Harness session file (session.v4.jsonl.zstd) is not one zstd stream but a series of frames
// appended as the session runs. Node's zstd decoder stops after the first frame, so Pitwall finds where
// each frame ends (RFC 8878: frame header, blocks, optional checksum) and decodes them one by one. That
// also lets the reader keep its place on a frame boundary and never decode a frame twice.
import * as zlib from 'node:zlib'

const decompress = (zlib as { zstdDecompressSync?: (b: Uint8Array) => Buffer }).zstdDecompressSync

/** False on a Node without zstd (before 22.15): the caller says so instead of showing nothing. */
export const ZSTD_SUPPORTED = typeof decompress === 'function'

/** The frame magic 28 B5 2F FD, read as a little-endian uint32. */
const MAGIC = 0xfd2fb528
/** A skippable frame's magic is 0x184D2A50 to 0x184D2A5F; a 4-byte size follows. */
const SKIPPABLE = 0x184d2a50

/**
 * Bytes the frame starting at `at` takes. 0 when the buffer ends inside it (still being written),
 * -1 when what is there is not a zstd frame.
 */
export function frameLength(buf: Uint8Array, at: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  if (at + 4 > buf.length) return 0
  const magic = view.getUint32(at, true)
  if ((magic & 0xfffffff0) >>> 0 === SKIPPABLE) {
    if (at + 8 > buf.length) return 0
    const size = 8 + view.getUint32(at + 4, true)
    return at + size > buf.length ? 0 : size
  }
  if (magic !== MAGIC) return -1
  if (at + 5 > buf.length) return 0
  const descriptor = buf[at + 4]
  const contentSize = descriptor >> 6
  const singleSegment = (descriptor >> 5) & 1
  const checksum = (descriptor >> 2) & 1
  const dictionary = descriptor & 3
  if (descriptor & 0x08) return -1 // reserved bit
  let p = at + 5
  if (!singleSegment) p += 1 // window descriptor
  p += [0, 1, 2, 4][dictionary]
  p += contentSize === 0 ? singleSegment : [0, 2, 4, 8][contentSize]
  for (;;) {
    if (p + 3 > buf.length) return 0
    const header = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)
    const type = (header >> 1) & 3
    if (type === 3) return -1 // reserved block type
    // An RLE block stores one byte, whatever size it expands to.
    p += 3 + (type === 1 ? 1 : header >>> 3)
    if (p > buf.length) return 0
    if (header & 1) break
  }
  if (checksum) p += 4
  return p > buf.length ? 0 : p - at
}

export interface Decoded {
  /** The decoded bytes of every whole frame, in order. */
  data: Buffer
  frames: number
  /** Bytes of `buf` those frames took: where the next read starts. */
  consumed: number
  /** The bytes at `consumed` are not a frame, or a frame would not decode. */
  bad: boolean
}

/** Decodes every whole frame in `buf` and stops at the first one that is incomplete or unreadable. */
export function decodeFrames(buf: Uint8Array): Decoded {
  const parts: Buffer[] = []
  let at = 0
  let frames = 0
  let bad = false
  while (decompress && at < buf.length) {
    const length = frameLength(buf, at)
    if (length <= 0) {
      bad = length < 0
      break
    }
    const frame = buf.subarray(at, at + length)
    // A skippable frame carries no content.
    if (((frame[0] | (frame[1] << 8) | (frame[2] << 16) | (frame[3] << 24)) >>> 0) !== MAGIC) {
      at += length
      continue
    }
    try {
      parts.push(decompress(frame))
    } catch {
      bad = true
      break
    }
    frames++
    at += length
  }
  return { data: Buffer.concat(parts), frames, consumed: at, bad }
}
