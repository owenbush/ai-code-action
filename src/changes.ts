import { execFile } from 'node:child_process'
import type { Stats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { isBlockedName, isProtectedPath } from './tools/workspace.js'

const execFileAsync = promisify(execFile)

const MAX_FILES = 300
const MAX_TOTAL_BYTES = 5_000_000

export interface Change {
  path: string
  /** Null when the file was deleted. */
  content: Buffer | null
  executable: boolean
}

export interface ChangeSet {
  changes: Change[]
  /** Changed files that are not published, with the reason. */
  leftOut: { path: string; reason: string }[]
}

/**
 * Run a read-only git command. It uses the checkout's own .git, which the
 * model can't write to, and gets none of the action's secrets.
 */
async function git(root: string, workTree: string, args: string[]): Promise<string> {
  const { PATH, HOME } = process.env
  const { stdout } = await execFileAsync(
    'git',
    [
      '-c', 'core.fsmonitor=false',
      '-c', `safe.directory=${root}`,
      `--git-dir=${path.join(root, '.git')}`,
      `--work-tree=${workTree}`,
      ...args,
    ],
    {
      cwd: workTree,
      env: { PATH, HOME, GIT_OPTIONAL_LOCKS: '0' },
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60_000,
    },
  )
  return stdout
}

/** The commit the checkout is on. */
export async function currentCommit(root: string): Promise<string> {
  try {
    return (await git(root, root, ['rev-parse', '--verify', 'HEAD'])).trim()
  } catch {
    throw new Error('local-write needs the repository checked out first, with actions/checkout')
  }
}

/**
 * Like lstat, but undefined if the file is missing, and "linked" if a folder on
 * the way to it is a link: a command could point one at files outside the copy.
 */
async function statInside(
  root: string,
  relative: string,
): Promise<Stats | 'linked' | undefined> {
  const full = path.join(root, relative)
  try {
    const parent = path.dirname(full)
    if ((await fs.realpath(parent)) !== parent) return 'linked'
    return await fs.lstat(full)
  } catch (err: any) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return undefined
    throw err
  }
}

const isExecutable = (stat: Stats) => (stat.mode & 0o100) !== 0

/**
 * Compare the model's copy with the untouched checkout. Ignored files, and
 * files that earlier workflow steps created, are not changes.
 */
export async function collectChanges(checkout: string, copy: string): Promise<ChangeSet> {
  const [root, dir] = await Promise.all([fs.realpath(checkout), fs.realpath(copy)])
  const [index, untracked] = await Promise.all([
    git(root, dir, ['ls-files', '--stage', '-z']),
    git(root, dir, ['ls-files', '--others', '--exclude-standard', '-z']),
  ])

  const tracked = new Set<string>()
  const submodules: string[] = []
  for (const entry of index.split('\0').filter(Boolean)) {
    const name = entry.slice(entry.indexOf('\t') + 1)
    if (entry.startsWith('160000')) submodules.push(name + '/')
    else tracked.add(name)
  }
  // A trailing slash marks a nested repository
  const added = untracked.split('\0').filter((name) => name && !name.endsWith('/'))

  const changes: Change[] = []
  const leftOut: ChangeSet['leftOut'] = []
  let totalBytes = 0

  for (const name of new Set([...tracked, ...added])) {
    if (submodules.some((prefix) => name.startsWith(prefix))) continue
    const [before, after] = await Promise.all([statInside(root, name), statInside(dir, name)])
    if (before === 'linked' || after === 'linked') {
      leftOut.push({ path: name, reason: 'its folder was replaced by a link' })
      continue
    }
    if (!before && !after) continue

    let content: Buffer | null = null
    if (after?.isFile()) {
      const old = before?.isFile() && before.size === after.size ? before : undefined
      if (!old && after.size > MAX_TOTAL_BYTES) {
        throw new Error(`"${name}" is too large to publish: the limit is ${MAX_TOTAL_BYTES} bytes`)
      }
      content = await fs.readFile(path.join(dir, name))
      if (old && isExecutable(old) === isExecutable(after) &&
        content.equals(await fs.readFile(path.join(root, name)))) continue
    } else if (after) {
      // Not a regular file. An unchanged link is fine, anything else is refused
      if (before?.isSymbolicLink() && after.isSymbolicLink() &&
        (await fs.readlink(path.join(root, name))) === (await fs.readlink(path.join(dir, name)))) continue
      if (!after.isDirectory()) {
        leftOut.push({ path: name, reason: 'not a regular file' })
        continue
      }
    }

    // Untracked files exist only on the runner, so there is nothing to delete
    if (content === null && !tracked.has(name)) continue

    if (name.split('/').some(isBlockedName)) {
      leftOut.push({ path: name, reason: 'may hold credentials' })
    } else if (isProtectedPath(name)) {
      leftOut.push({ path: name, reason: 'workflow files can\'t be changed' })
    } else {
      totalBytes += content?.length ?? 0
      changes.push({ path: name, content, executable: !!after && isExecutable(after) })
      if (changes.length > MAX_FILES || totalBytes > MAX_TOTAL_BYTES) {
        throw new Error(
          `Too many changes to publish: the limit is ${MAX_FILES} files and ${MAX_TOTAL_BYTES} bytes. ` +
            'Check that build output is in .gitignore.',
        )
      }
    }
  }

  return leaveOutFiltered(root, dir, { changes, leftOut })
}

/** Git LFS and similar filters store something other than the file's content. */
async function leaveOutFiltered(root: string, dir: string, set: ChangeSet): Promise<ChangeSet> {
  if (!set.changes.length) return set
  const names = set.changes.map((change) => change.path)
  const fields = (await git(root, dir, ['check-attr', '-z', 'filter', '--', ...names])).split('\0')
  const filtered = new Set<string>()
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (!['unspecified', 'unset'].includes(fields[i + 2])) filtered.add(fields[i])
  }
  return {
    changes: set.changes.filter((c) => !filtered.has(c.path) || c.content === null),
    leftOut: [
      ...set.leftOut,
      ...set.changes
        .filter((c) => filtered.has(c.path) && c.content !== null)
        .map((c) => ({ path: c.path, reason: 'uses a git filter, such as Git LFS' })),
    ],
  }
}
