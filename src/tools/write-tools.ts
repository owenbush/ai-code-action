import { tool } from 'ai'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { safeWritePath } from './workspace.js'

const MAX_BYTES = 1_000_000

/** O_NOFOLLOW: fail instead of writing through a link. */
async function save(target: string, content: string): Promise<void> {
  const { O_WRONLY, O_CREAT, O_TRUNC, O_NOFOLLOW } = constants
  const handle = await fs.open(target, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, 0o644)
  try {
    await handle.writeFile(content, 'utf-8')
  } finally {
    await handle.close()
  }
}

function assertSize(content: string): void {
  if (Buffer.byteLength(content) > MAX_BYTES) {
    throw new Error(`Files are limited to ${MAX_BYTES} bytes`)
  }
}

/** Tools that change files in the working copy at `root`, never the checkout. */
export function createWriteTools(root: string) {
  const filePath = z.string().describe('Relative path to the file from the repo root')
  return {
    write_file: tool({
      description:
        'Create a file, or replace all of its content. Prefer edit_file for small changes to an existing file. ' +
        'All file changes are proposed in a pull request when you finish.',
      inputSchema: z.object({
        path: filePath,
        content: z.string().describe('The full content of the file'),
      }),
      execute: async ({ path: requested, content }) => {
        assertSize(content)
        const target = await safeWritePath(requested, root)
        await fs.mkdir(path.dirname(target), { recursive: true })
        await save(target, content)
        return `Wrote ${requested}`
      },
    }),

    edit_file: tool({
      description:
        'Replace one piece of text in an existing file. oldText must match exactly, and appear only once in the file.',
      inputSchema: z.object({
        path: filePath,
        oldText: z.string().min(1).describe('The exact text to replace'),
        newText: z.string().describe('The text to put in its place'),
      }),
      execute: async ({ path: requested, oldText, newText }) => {
        const target = await safeWritePath(requested, root)
        const stat = await fs.lstat(target)
        if (stat.size > MAX_BYTES) throw new Error(`"${requested}" is too large to edit`)
        // "fatal" rejects binary files instead of corrupting them
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
          .decode(await fs.readFile(target))
        const at = text.indexOf(oldText)
        if (at === -1) throw new Error(`oldText was not found in "${requested}"`)
        if (text.indexOf(oldText, at + 1) !== -1) {
          throw new Error(`oldText appears more than once in "${requested}": include more of the surrounding text`)
        }
        const updated = text.slice(0, at) + newText + text.slice(at + oldText.length)
        assertSize(updated)
        await save(target, updated)
        return `Edited ${requested}`
      },
    }),

    delete_file: tool({
      description: 'Delete a file from the repository.',
      inputSchema: z.object({ path: filePath }),
      execute: async ({ path: requested }) => {
        await fs.unlink(await safeWritePath(requested, root))
        return `Deleted ${requested}`
      },
    }),
  }
}
