import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { isBlockedName, workspace } from './tools/workspace.js'

const execFileAsync = promisify(execFile)

const COMMAND_TIMEOUT_MS = 60_000
const PULL_TIMEOUT_MS = 5 * 60_000
const MAX_OUTPUT_BYTES = 1024 * 1024

export interface Sandbox {
  run(command: string): Promise<string>
  close(): Promise<void>
}

/** What the docker CLI itself needs. None of this reaches the container. */
function dockerEnv(): NodeJS.ProcessEnv {
  const keep = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT']
  return Object.fromEntries(
    keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]),
  )
}

function docker(args: string[], timeout: number) {
  return execFileAsync('docker', args, {
    env: dockerEnv(),
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: MAX_OUTPUT_BYTES,
  })
}

/** Must start with a letter or digit so it can't be read as a docker option. */
export function assertValidImage(image: string): void {
  if (!/^[a-z0-9][a-z0-9._\-/:@]*$/i.test(image)) {
    throw new Error(`Invalid shell-image: "${image}"`)
  }
}

export function dockerRunArgs(options: {
  name: string
  image: string
  dir: string
  uid: number
  gid: number
  command: string
}): string[] {
  const { name, image, dir, uid, gid, command } = options
  return [
    'run', '--rm', '--init', '--name', name,
    '--pull', 'never',
    '--network', 'none',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--user', `${uid}:${gid}`,
    '--pids-limit', '256',
    '--memory', '2g', '--memory-swap', '2g',
    '--cpus', '2',
    '--read-only',
    '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=512m,mode=1777',
    '--mount', `type=bind,src=${dir},dst=/work`,
    '--workdir', '/work',
    '--env', 'HOME=/tmp', '--env', 'CI=true',
    '--log-driver', 'none',
    '--no-healthcheck',
    '--entrypoint', 'bash',
    image, '-c', command,
  ]
}

/** Copy the repo without credentials. Links stay links, so none are followed. */
async function copyWorkspace(): Promise<string> {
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
    return dir
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true })
    throw err
  }
}

/**
 * Prepare a sandbox for model-written commands. Every failure here throws:
 * there is no fallback that runs commands directly on the runner.
 */
export async function createSandbox(
  image: string,
  timeoutMs = COMMAND_TIMEOUT_MS,
): Promise<Sandbox> {
  assertValidImage(image)

  const uid = process.getuid?.()
  const gid = process.getgid?.()
  if (!uid || gid === undefined) {
    throw new Error('The shell tool needs a Linux runner with a non-root user')
  }

  let serverOs = ''
  try {
    const { stdout } = await docker(['version', '--format', '{{.Server.Os}}'], 30_000)
    serverOs = stdout.trim()
  } catch {
    // Reported below
  }
  if (serverOs !== 'linux') {
    throw new Error(
      'The shell tool needs Docker with Linux containers to sandbox commands, and it is not available on this runner',
    )
  }

  try {
    await docker(['image', 'inspect', image], 30_000)
  } catch {
    await docker(['pull', '--quiet', image], PULL_TIMEOUT_MS)
  }

  const dir = await copyWorkspace()
  const running = new Set<string>()

  // Killing the docker CLI leaves its container running, so remove it by name
  const remove = async (name: string) => {
    await docker(['rm', '--force', name], 30_000).catch(() => {})
    running.delete(name)
  }

  const sandbox: Sandbox = {
    async run(command) {
      const name = `ai-code-action-${randomUUID()}`
      running.add(name)
      const args = dockerRunArgs({ name, image, dir, uid, gid, command })
      try {
        const { stdout, stderr } = await docker(args, timeoutMs)
        return formatResult('0', stdout, stderr)
      } catch (err: any) {
        const status =
          err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
            ? 'stopped: too much output'
            : err.killed
              ? 'timed out'
              : String(err.code ?? 'unknown')
        return formatResult(status, err.stdout ?? '', err.stderr ?? '')
      } finally {
        await remove(name)
      }
    },
    async close() {
      await Promise.all([...running].map(remove))
      await fs.rm(dir, { recursive: true, force: true })
    },
  }

  // Catch a missing bash, or a folder Docker can't see, before the model starts
  const probe = await sandbox.run('true')
  if (probe !== 'Exit code: 0') {
    await sandbox.close()
    throw new Error(`The shell sandbox could not start with "${image}". ${probe}`)
  }
  return sandbox
}

function formatResult(status: string, stdout: string, stderr: string): string {
  return [
    `Exit code: ${status}`,
    stdout && `Stdout:\n${stdout.slice(0, 10_000)}`,
    stderr && `Stderr:\n${stderr.slice(0, 5_000)}`,
  ]
    .filter(Boolean)
    .join('\n')
}
