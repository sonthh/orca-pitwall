// One DeepSeek Harness session: its transcript, plain or in zstd frames, read as it grows.
// DSH records no token usage and runs behind a gateway or a plan Pitwall cannot price: no context
// gauge and no cost rather than invented ones.
import { promises as fs } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import type { SubagentView } from '../../shared/types'
import { LOG_HORIZON_MS, LOOKUP_DELAYS_MS, type ReaderSinks, type SessionLocator, type TranscriptReader } from '../adapter'
import { DshParser } from './parse'
import { decodeFrames, ZSTD_SUPPORTED } from './zstd'

/** Most bytes read in one poll; a longer file is caught up over the next polls. */
const MAX_READ = 8 * 1024 * 1024
/** A single frame larger than this is not one DSH writes: the file is treated as unreadable. */
const MAX_FRAME = 64 * 1024 * 1024

export class DshSession implements TranscriptReader {
  parser: DshParser
  path: string | null = null
  /** The file is compressed and cannot be decoded here: no zstd in this Node, or bytes that are not frames. */
  undecodable = false
  private offset = 0
  private rest = ''
  private decoder = new StringDecoder('utf8')
  private caughtUp = false
  private mtime = 0
  private lastLookup = 0
  private misses = 0
  private busy = false
  /** Bytes to read next time, grown when one frame does not fit in a read. */
  private want = MAX_READ

  constructor(
    readonly sessionId: string,
    readonly agentKey: string,
    private readonly sinks: ReaderSinks
  ) {
    this.parser = this.makeParser()
  }

  private makeParser(): DshParser {
    const fresh = (at: number) => Date.now() - at < LOG_HORIZON_MS
    const p = new DshParser((e) => {
      if (fresh(e.at)) this.sinks.event(e)
    })
    const shown = new Set<string>()
    p.onTool = (use) => {
      if (!fresh(use.at)) return
      shown.add(use.id)
      if (shown.size > 500) shown.clear()
      this.sinks.tool(use)
    }
    p.onResult = (id, res) => {
      if (shown.has(id)) this.sinks.result(id, res)
    }
    return p
  }

  get found(): boolean {
    return this.path !== null && !this.undecodable
  }

  get loading(): boolean {
    return this.found && !this.caughtUp
  }

  lastActivity(): number {
    return Math.max(this.mtime, this.parser.lastAt)
  }

  private restart(): void {
    this.offset = 0
    this.rest = ''
    this.decoder = new StringDecoder('utf8')
    this.caughtUp = false
    this.undecodable = false
    this.want = MAX_READ
    this.parser = this.makeParser()
  }

  async poll(locator: SessionLocator): Promise<boolean> {
    if (this.busy) return false
    this.busy = true
    try {
      return await this.read(locator)
    } finally {
      this.busy = false
    }
  }

  private async read(locator: SessionLocator): Promise<boolean> {
    if (!this.path) {
      const wait = LOOKUP_DELAYS_MS[Math.min(this.misses, LOOKUP_DELAYS_MS.length - 1)]
      if (Date.now() - this.lastLookup < wait) return false
      this.lastLookup = Date.now()
      this.path = await locator.find(this.sessionId)
      if (!this.path) {
        this.misses++
        return false
      }
      this.misses = 0
    }
    let st
    try {
      st = await fs.stat(this.path)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false
      // Gone: if it comes back it is read from the start, so the parser starts over too.
      this.path = null
      this.restart()
      return true
    }
    this.mtime = st.mtimeMs
    let changed = false
    if (st.size < this.offset) {
      this.restart()
      changed = true
    }
    if (st.size === this.offset || this.undecodable) {
      this.caughtUp = true
      return changed
    }
    const zstd = this.path.endsWith('.zstd')
    if (zstd && !ZSTD_SUPPORTED) {
      this.undecodable = true
      return true
    }
    const chunk = Buffer.allocUnsafe(Math.min(st.size - this.offset, this.want))
    const fh = await fs.open(this.path, 'r')
    let read: number
    try {
      read = (await fh.read(chunk, 0, chunk.length, this.offset)).bytesRead
    } finally {
      await fh.close()
    }
    if (read <= 0) return changed
    let bytes: Uint8Array = chunk.subarray(0, read)
    if (zstd) {
      const d = decodeFrames(bytes)
      if (d.bad) {
        this.undecodable = true
        return true
      }
      if (!d.consumed) {
        // No whole frame in what was read: the last one is still being written, or it is larger than the read.
        if (read === this.want && this.want < MAX_FRAME) this.want *= 2
        else if (read === this.want) this.undecodable = true
        else this.caughtUp = true
        return changed || this.undecodable
      }
      this.want = MAX_READ
      this.offset += d.consumed
      bytes = d.data
      // What is left is at most a frame in the middle of being written.
      this.caughtUp = this.offset + (read - d.consumed) >= st.size
    } else {
      this.offset += read
      this.caughtUp = this.offset >= st.size
    }
    const lines = (this.rest + this.decoder.write(bytes as Buffer)).split('\n')
    this.rest = lines.pop() ?? ''
    for (const l of lines) this.parser.line(l)
    return true
  }

  retry(): void {
    this.misses = 0
    this.lastLookup = 0
  }

  totalCost(): number | null {
    return null
  }

  turnSubCost(): number {
    return 0
  }

  subagents(_now: number): SubagentView[] {
    return []
  }
}
