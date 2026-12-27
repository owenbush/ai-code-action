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
 * Resolve a model-supplied path to a real path inside the workspace.
 * Checked before and after following symlinks: a repo can contain a link to
 * /proc/self/environ or to its own .git directory.
 */
export async function safePath(requested: string): Promise<string> {
  const lexical = path.resolve(workspace, requested)
  assertInside(path.resolve(workspace), lexical, requested)

  const [realRoot, realTarget] = await Promise.all([
    fs.realpath(workspace),
    fs.realpath(lexical),
  ])
  assertInside(realRoot, realTarget, requested)
  return realTarget
}

export { workspace }
