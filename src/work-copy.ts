import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isBlockedName, workspace } from './tools/workspace.js'

/** A throwaway copy of the repo that the model's tools work on. */
export interface WorkCopy {
  dir: string
  /**
   * Run one task at a time. Models can call tools in parallel, and a running
   * command could swap a file for a link while another tool is opening it.
   */
  exclusive<T>(task: () => Promise<T>): Promise<T>
  /** Refuse all further use, because something may still be changing files. */
  markUnsafe(reason: string): void
  close(): Promise<void>
}

/** Copy the repo without credentials. Links stay links, so none are followed. */
export async function createWorkCopy(): Promise<WorkCopy> {
  const parent = await fs.realpath(process.env.RUNNER_TEMP || os.tmpdir())
  const root = await fs.realpath(workspace)
  const dir = await fs.mkdtemp(path.join(parent, 'ai-code-action-'))
  try {
    await fs.cp(root, dir, {
      recursive: true,
      verbatimSymlinks: true,
      filter: async (source) => {
        if (source === root) return true
        if (isBlockedName(path.basename(source))) return false
        const stat = await fs.lstat(source)
        return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink()
      },
    })
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true })
    throw err
  }

  let last: Promise<unknown> = Promise.resolve()
  let unsafe: string | undefined
  return {
    dir,
    exclusive(task) {
      const next = last.then(() => {
        if (unsafe) throw new Error(unsafe)
        return task()
      })
      last = next.catch(() => {})
      return next
    },
    markUnsafe(reason) {
      unsafe = reason
    },
    async close() {
      await fs.rm(dir, { recursive: true, force: true })
    },
  }
}
