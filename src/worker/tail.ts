// Reads a transcript file as it grows. Shared by every adapter that keeps one JSON object per line.
import { promises as fs } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

/** Reads a file as it grows, one complete line at a time. Restarts when the file shrinks. */
export class Tail {
  offset = 0
  mtime = 0
  private rest = ''
  private decoder = new StringDecoder('utf8')
  private busy = false
  /** False until a poll has read to the end of the file once (a long transcript takes several polls). */
  caughtUp = false

  constructor(readonly path: string) {}

  /**
   * Calls onLine for each new complete line; returns 'reset' when the file was rewritten. `onReset` runs
   * before the rewritten file's first line, so the caller can start its totals over before they arrive.
   */
  async poll(onLine: (line: string) => void, maxBytes = 16 * 1024 * 1024, onReset: () => void = () => {}): Promise<'none' | 'read' | 'reset' | 'gone'> {
    if (this.busy) return 'none'
    this.busy = true
    try {
      let st
      try {
        st = await fs.stat(this.path)
      } catch (err) {
        // Only a missing file is gone; a passing error (too many open files, permissions) is retried.
        return (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : 'none'
      }
      this.mtime = st.mtimeMs
      let result: 'none' | 'read' | 'reset' = 'none'
      if (st.size < this.offset) {
        this.offset = 0
        this.rest = ''
        this.decoder = new StringDecoder('utf8')
        result = 'reset'
        onReset()
      }
      if (st.size === this.offset) {
        this.caughtUp = true
        return result
      }
      const fh = await fs.open(this.path, 'r')
      try {
        const end = Math.min(st.size, this.offset + maxBytes)
        // Sized to what is new: a live session appends a few KB per poll.
        const chunk = Buffer.allocUnsafe(Math.min(1024 * 1024, end - this.offset))
        while (this.offset < end) {
          const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, end - this.offset), this.offset)
          if (bytesRead <= 0) break
          this.offset += bytesRead
          const text = this.rest + this.decoder.write(chunk.subarray(0, bytesRead))
          const lines = text.split('\n')
          this.rest = lines.pop() ?? ''
          for (const l of lines) onLine(l)
        }
      } finally {
        await fh.close()
      }
      this.caughtUp = this.offset >= st.size
      return result === 'reset' ? 'reset' : 'read'
    } finally {
      this.busy = false
    }
  }
}
