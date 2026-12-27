import * as core from '@actions/core'
import {
  resolveGithubTools,
  type GithubToolOptions,
  type Preset,
} from './github-tools.js'
import { readFile } from './tools/read-file.js'
import { listDirectory } from './tools/list-directory.js'
import { searchFiles } from './tools/search-files.js'
import { createRunCommand } from './tools/run-command.js'
import type { Sandbox } from './sandbox.js'

const VALID_PRESETS = new Set<string>([
  'code-review',
  'issue-triage',
  'repo-explorer',
  'ci-ops',
  'maintainer',
])

const LOCAL_FILE_TOOLS = {
  read_file: readFile,
  list_directory: listDirectory,
  search_files: searchFiles,
} as const

const VALID_FLAGS = new Set(['local-files', 'shell'])

export function resolveTools(
  preset: string,
  toolFlags: string[],
  github: Omit<GithubToolOptions, 'preset'>,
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

  let tools = resolveGithubTools({ ...github, preset: preset as Preset })

  if (toolFlags.includes('local-files')) {
    tools = { ...tools, ...LOCAL_FILE_TOOLS }
  }

  if (sandbox) {
    tools = { ...tools, run_command: createRunCommand(sandbox) }
  }

  return tools
}
