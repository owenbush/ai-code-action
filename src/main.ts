import * as core from '@actions/core'
import * as github from '@actions/github'
import { collectChanges, currentCommit } from './changes.js'
import { assertEventAllowed, assertLocalWriteAllowed, assertShellAllowed, isTrustedEvent } from './policy.js'
import { publishChanges } from './publish.js'
import { redactSecrets } from './redact.js'
import { resolveModel } from './resolve-model.js'
import { resolveTools } from './resolve-tools.js'
import { createSandbox, type Sandbox } from './sandbox.js'
import { formatUsage, runAgentLoop } from './agent-loop.js'
import { writeOutput } from './output.js'
import { workspace } from './tools/workspace.js'
import { createWorkCopy } from './work-copy.js'

function getBooleanInputSafe(name: string): boolean {
  try {
    return core.getBooleanInput(name)
  } catch {
    throw new Error(
      `Invalid value for "${name}": "${core.getInput(name)}". Must be true or false.`,
    )
  }
}

const MAX_STEPS_CEILING = 100

function getPositiveInt(name: string, fallback: string): number {
  const raw = core.getInput(name) || fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid ${name}: "${raw}"`)
  }
  return value
}

function warnCleanup(err: unknown): void {
  core.warning(`Could not clean up the working copy: ${err}`)
}

/** GitHub sends these signals when a workflow run is cancelled. */
function cleanUpOnCancel(cleanUp: () => Promise<void>): void {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      cleanUp().finally(() => process.exit(1))
    })
  }
}

async function run(): Promise<void> {
  const { eventName } = github.context
  assertEventAllowed(eventName)

  const prompt = core.getInput('prompt', { required: true })
  const provider = core.getInput('provider') || 'anthropic'
  const apiKey = core.getInput('api-key', { required: true })
  core.setSecret(apiKey)
  const modelId = core.getInput('model') || undefined
  const baseUrl = core.getInput('base-url') || undefined
  const system = core.getInput('system') || undefined
  const preset = core.getInput('preset') || 'code-review'
  const toolFlags = (core.getInput('tools') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const maxStepsRaw = getPositiveInt('max-steps', '15')
  const maxTotalTokens = getPositiveInt('max-total-tokens', '500000')
  const maxSteps = Math.min(maxStepsRaw, MAX_STEPS_CEILING)
  if (maxStepsRaw > MAX_STEPS_CEILING) {
    core.warning(
      `max-steps capped to ${MAX_STEPS_CEILING} (was ${maxStepsRaw})`,
    )
  }
  const comment = getBooleanInputSafe('comment')
  const schema = core.getInput('schema') || undefined
  const githubToken = core.getInput('github-token')
  const allowGithubWrites = getBooleanInputSafe('allow-github-writes')
  const allowShellOnUntrusted = getBooleanInputSafe(
    'allow-shell-on-untrusted-events',
  )

  const isPREvent = !!github.context.payload.pull_request

  if (!githubToken && (comment || isPREvent)) {
    throw new Error(
      'github-token is required when comment is enabled or running on a pull_request event',
    )
  }

  const useShell = toolFlags.includes('shell')
  if (useShell) assertShellAllowed(eventName, allowShellOnUntrusted)

  const useWrite = toolFlags.includes('local-write')
  if (useWrite) {
    assertLocalWriteAllowed(eventName)
    if (!githubToken) throw new Error('github-token is required for local-write')
  }
  const prTitle = core.getInput('pr-title') || 'Changes from AI Code Action'

  core.info(`Provider: ${provider}`)
  core.info(`Model: ${modelId || '(default)'}`)
  core.info(`Preset: ${preset}`)
  core.info(`Max steps: ${maxSteps}`)
  core.info(`Tools: ${toolFlags.length ? toolFlags.join(', ') : '(github only)'}`)
  core.info(`GitHub writes: ${allowGithubWrites ? 'enabled' : 'disabled'}`)
  if (schema) core.info('Structured output: enabled')

  const model = resolveModel(provider, modelId, apiKey, baseUrl)
  const commit = useWrite ? await currentCommit(workspace) : ''
  // The model never works on the checkout itself when it can change files
  const copy = useShell || useWrite ? await createWorkCopy() : undefined
  let sandbox: Sandbox | undefined
  const cleanUp = async () => {
    await sandbox?.close().catch(warnCleanup)
    await copy?.close().catch(warnCleanup)
  }

  try {
    if (copy) cleanUpOnCancel(cleanUp)
    if (copy && useShell) {
      const image = core.getInput('shell-image') || 'node:24'
      core.info(`Shell sandbox: ${image}`)
      sandbox = await createSandbox(copy, image)
    }

    const tools = resolveTools(preset, toolFlags, {
      ...github.context.repo,
      token: githubToken,
      allowWrites: allowGithubWrites,
      trustedEvent: isTrustedEvent(eventName),
    }, copy, sandbox)

    const result = await runAgentLoop({
      model,
      tools,
      system,
      prompt,
      maxSteps,
      maxTotalTokens,
      schema,
      githubToken,
    })

    core.info(
      `Completed in ${result.steps} steps with ${result.toolCalls.length} tool calls`,
    )
    core.info(formatUsage(result.usage))
    if (!result.finished) core.warning('The model stopped before it finished')

    const secrets = [apiKey, githubToken]
    await writeOutput({
      text: redactSecrets(result.text, secrets),
      json: result.json && redactSecrets(result.json, secrets),
      comment,
      githubToken,
    })

    if (copy && useWrite) {
      const set = await copy.exclusive(() => collectChanges(workspace, copy.dir))
      for (const { path, reason } of set.leftOut) {
        core.warning(`Left out ${JSON.stringify(path)}: ${reason}`)
      }
      if (!set.changes.length) {
        core.info('No changes to propose')
      } else {
        const url = await publishChanges({
          set, commit, title: prTitle, text: result.text, finished: result.finished, githubToken, secrets,
        })
        core.setOutput('pull-request-url', url)
        core.info(`Opened a pull request with ${set.changes.length} changed files: ${url}`)
      }
    }
  } finally {
    await cleanUp()
  }
}

run().catch((error) => {
  core.setFailed(error instanceof Error ? error.message : String(error))
})
