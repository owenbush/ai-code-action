import * as core from '@actions/core'
import {
  resolveGithubTools,
  type GithubToolOptions,
  type Preset,
} from './github-tools.js'
import { createReadFile } from './tools/read-file.js'
import { createListDirectory } from './tools/list-directory.js'
import { createSearchFiles } from './tools/search-files.js'
import { createWriteTools } from './tools/write-tools.js'
import { createRunCommand } from './tools/run-command.js'
import type { Sandbox } from './sandbox.js'
import type { WorkCopy } from './work-copy.js'

const VALID_PRESETS = new Set<string>([
  'code-review',
  'issue-triage',
  'repo-explorer',
  'ci-ops',
  'maintainer',
])

const VALID_FLAGS = new Set(['local-files', 'local-write', 'shell'])

/** Make tools that share a working copy wait for each other. */
function takeTurns(tools: Record<string, any>, copy: WorkCopy): Record<string, any> {
  return Object.fromEntries(
    Object.entries(tools).map(([name, original]) => [
      name,
      {
        ...original,
        execute: (args: unknown, context: unknown) =>
          copy.exclusive(async () => original.execute(args, context)),
      },
    ]),
  )
}

export function resolveTools(
  preset: string,
  toolFlags: string[],
  github: Omit<GithubToolOptions, 'preset'>,
  copy?: WorkCopy,
  sandbox?: Sandbox,
): Record<string, any> {
  if (!VALID_PRESETS.has(preset)) {
    throw new Error(
      `Invalid preset "${preset}". Valid presets: ${[...VALID_PRESETS].join(', ')}`,
    )
  }

  for (const flag of toolFlags) {
    if (!VALID_FLAGS.has(flag)) {
      core.warning(`Unknown tool flag: "${flag}"`)
    }
  }

  const canWrite = toolFlags.includes('local-write')
  let local: Record<string, any> = {}

  // Writing is little use without reading, so local-write includes both
  if (canWrite || toolFlags.includes('local-files')) {
    local = {
      read_file: createReadFile(copy?.dir),
      list_directory: createListDirectory(copy?.dir),
      search_files: createSearchFiles(copy?.dir),
    }
  }
  if (canWrite) {
    if (!copy) throw new Error('local-write needs a working copy')
    Object.assign(local, createWriteTools(copy.dir))
  }
  if (sandbox) local.run_command = createRunCommand(sandbox)

  return {
    ...resolveGithubTools({ ...github, preset: preset as Preset }),
    ...(copy ? takeTurns(local, copy) : local),
  }
}
