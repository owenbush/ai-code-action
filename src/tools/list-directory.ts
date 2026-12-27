import { tool } from 'ai'
import { z } from 'zod'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isBlockedName, safePath, workspace } from './workspace.js'

const MAX_ENTRIES = 1_000

async function listRecursive(
  root: string,
  dir: string,
  maxDepth: number,
  depth = 0,
): Promise<string[]> {
  if (depth >= maxDepth) return []
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const results: string[] = []

  for (const entry of entries) {
    if (isBlockedName(entry.name) || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    const rel = path.relative(root, full)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      results.push(rel + '/')
      results.push(...(await listRecursive(root, full, maxDepth, depth + 1)))
    } else {
      results.push(rel)
    }
  }

  return results
}

export const createListDirectory = (root = workspace) => tool({
  description:
    'List files and directories in the repository. Skips .git and node_modules.',
  inputSchema: z.object({
    path: z
      .string()
      .default('.')
      .describe('Relative directory path from the repo root'),
    depth: z
      .number()
      .int()
      .min(1)
      .max(5)
      .default(2)
      .describe('Maximum directory depth to recurse (1-5)'),
  }),
  execute: async ({ path: dirPath, depth }) => {
    const realRoot = await safePath('.', root)
    const resolved = await safePath(dirPath, root)
    const files = await listRecursive(realRoot, resolved, depth)
    if (files.length > MAX_ENTRIES) {
      return [
        ...files.slice(0, MAX_ENTRIES),
        `[truncated: showing ${MAX_ENTRIES} of ${files.length} entries]`,
      ].join('\n')
    }
    return files.join('\n')
  },
})
