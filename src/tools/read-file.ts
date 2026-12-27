import { tool } from 'ai'
import { z } from 'zod'
import fs from 'node:fs/promises'
import { safePath, workspace } from './workspace.js'

const MAX_BYTES = 100_000

export const createReadFile = (root = workspace) => tool({
  description:
    'Read a file in the repository. Files over 100 KB are truncated.',
  inputSchema: z.object({
    path: z.string().describe('Relative path to the file from the repo root'),
  }),
  execute: async ({ path: filePath }) => {
    const resolved = await safePath(filePath, root)
    // Reject FIFOs and devices before opening: opening one can block forever
    if (!(await fs.stat(resolved)).isFile()) {
      throw new Error(`"${filePath}" is not a regular file`)
    }
    const handle = await fs.open(resolved, 'r')
    try {
      const { size } = await handle.stat()
      const buffer = Buffer.alloc(Math.min(size, MAX_BYTES))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      const text = buffer.toString('utf-8', 0, bytesRead)
      return size > MAX_BYTES
        ? `${text}\n[truncated: showing ${MAX_BYTES} of ${size} bytes]`
        : text
    } finally {
      await handle.close()
    }
  },
})
