import fs from 'node:fs/promises'
import path from 'node:path'

const workspace = process.env.GITHUB_WORKSPACE || process.cwd()

/**
 * Files that hold credentials inside a checkout:
 * - .git: actions/checkout can store the GitHub token in .git/config
 * - gha-creds-*.json: written by google-github-actions/auth
 */
export function isBlockedName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower === '.git' || /^gha-creds-.*\.json$/.test(lower)
}

/** Changing a workflow could run code with secrets before anyone reviews it. */
export function isProtectedPath(relative: string): boolean {
  return /^\.github\/(workflows|actions)(\/|$)/i.test(relative.split(path.sep).join('/'))
}

function assertInside(root: string, target: string, requested: string): void {
  const rel = path.relative(root, target)
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error(`Path "${requested}" escapes the workspace`)
  }
  if (rel.split(path.sep).some(isBlockedName)) {
    throw new Error(`Path "${requested}" is blocked`)
  }
}

/**
 * Resolve a model-supplied path to a real path inside `root`.
 * Checked before and after following symlinks: a repo can contain a link to
 * /proc/self/environ or to its own .git directory.
 */
export async function safePath(requested: string, root = workspace): Promise<string> {
  const lexical = path.resolve(root, requested)
  assertInside(path.resolve(root), lexical, requested)

  const [realRoot, realTarget] = await Promise.all([
    fs.realpath(root),
    fs.realpath(lexical),
  ])
  assertInside(realRoot, realTarget, requested)
  return realTarget
}

/**
 * Resolve a path to write, which may not exist yet. Links are refused anywhere
 * in the path, so a write always lands where its name says.
 */
export async function safeWritePath(requested: string, root: string): Promise<string> {
  const realRoot = await fs.realpath(root)
  const target = path.resolve(realRoot, requested)
  assertInside(realRoot, target, requested)
  const relative = path.relative(realRoot, target)
  if (isProtectedPath(relative)) {
    throw new Error(`Path "${requested}" is blocked: workflow files can't be changed`)
  }

  const parts = relative.split(path.sep)
  let current = realRoot
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part)
    const isLast = i === parts.length - 1
    const stat = await fs.lstat(current).catch((err) => {
      if (err.code === 'ENOENT') return undefined
      throw err
    })
    if (!stat) break
    if (isLast ? !stat.isFile() : !stat.isDirectory()) {
      throw new Error(`Path "${requested}" is not a regular file in a regular folder`)
    }
  }
  return target
}

export { workspace }
