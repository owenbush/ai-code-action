import { tool } from 'ai'
import { z } from 'zod'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { workspace } from './workspace.js'

const execFileAsync = promisify(execFile)

const TIMEOUT_MS = 60_000

/**
 * Only these variables reach the command. The action's own environment holds
 * the API key and GitHub token (INPUT_*). This stops accidental leaks; it is
 * not a sandbox, since a command runs as the same user as the action.
 */
const ENV_ALLOWLIST = [
  'PATH', 'HOME', 'USER', 'SHELL', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR', 'CI',
  'RUNNER_OS', 'RUNNER_ARCH', 'RUNNER_TEMP', 'RUNNER_TOOL_CACHE',
  'GITHUB_ACTIONS', 'GITHUB_WORKSPACE', 'GITHUB_REPOSITORY', 'GITHUB_SHA',
  'GITHUB_REF', 'JAVA_HOME', 'GOROOT', 'GOPATH',
]

export function commandEnv(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    ENV_ALLOWLIST.filter((k) => source[k] !== undefined).map((k) => [
      k,
      source[k],
    ]),
  )
}

export const runCommand = tool({
  description:
    'Execute a shell command in the repository workspace. Use for running tests, linters, build scripts, etc. Commands time out after 60 seconds. WARNING: This tool has full shell access — do not use with untrusted prompts.',
  inputSchema: z.object({
    command: z.string().describe('The shell command to execute'),
  }),
  execute: async ({ command }) => {
    try {
      const { stdout, stderr } = await execFileAsync(
        'bash',
        ['-c', command],
        {
          cwd: workspace,
          env: commandEnv(),
          timeout: TIMEOUT_MS,
          maxBuffer: 1024 * 1024,
        },
      )

      const output = [
        'Exit code: 0',
        stdout ? `\nStdout:\n${stdout.slice(0, 10_000)}` : '',
        stderr ? `\nStderr:\n${stderr.slice(0, 5_000)}` : '',
      ].join('')

      return output
    } catch (err: any) {
      const exitCode = err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
        ? 'buffer exceeded'
        : err.killed
          ? 'timed out'
          : err.code ?? 'unknown'
      const stderr = err.stderr?.slice(0, 5_000) ?? ''
      const stdout = err.stdout?.slice(0, 10_000) ?? ''
      return `Exit code: ${exitCode}\n${stdout ? `Stdout:\n${stdout}\n` : ''}${stderr ? `Stderr:\n${stderr}` : ''}`
    }
  },
})
