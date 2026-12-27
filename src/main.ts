import * as core from '@actions/core'
import * as github from '@actions/github'
import { assertEventAllowed, assertShellAllowed, isTrustedEvent } from './policy.js'
import { redactSecrets } from './redact.js'
import { resolveModel } from './resolve-model.js'
import { resolveTools } from './resolve-tools.js'
import { createSandbox, type Sandbox } from './sandbox.js'
import { formatUsage, runAgentLoop } from './agent-loop.js'
import { writeOutput } from './output.js'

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
  core.warning(`Could not clean up the shell sandbox: ${err}`)
}

/** GitHub sends these signals when a workflow run is cancelled. */
function cleanUpOnCancel(sandbox: Sandbox): void {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      sandbox.close().catch(warnCleanup).finally(() => process.exit(1))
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

  if (toolFlags.includes('shell')) {
    assertShellAllowed(eventName, allowShellOnUntrusted)
  }

  core.info(`Provider: ${provider}`)
  core.info(`Model: ${modelId || '(default)'}`)
  core.info(`Preset: ${preset}`)
  core.info(`Max steps: ${maxSteps}`)
  core.info(`Tools: ${toolFlags.length ? toolFlags.join(', ') : '(github only)'}`)
  core.info(`GitHub writes: ${allowGithubWrites ? 'enabled' : 'disabled'}`)
  if (schema) core.info('Structured output: enabled')

  const model = resolveModel(provider, modelId, apiKey, baseUrl)
  let sandbox: Sandbox | undefined
  if (toolFlags.includes('shell')) {
    const image = core.getInput('shell-image') || 'node:24'
    core.info(`Shell sandbox: ${image}`)
    sandbox = await createSandbox(image)
    cleanUpOnCancel(sandbox)
  }

  const tools = resolveTools(preset, toolFlags, {
    ...github.context.repo,
    token: githubToken,
    allowWrites: allowGithubWrites,
    trustedEvent: isTrustedEvent(eventName),
  }, sandbox)

  const result = await runAgentLoop({
    model,
    tools,
    system,
    prompt,
    maxSteps,
    maxTotalTokens,
    schema,
    githubToken,
  }).finally(() => sandbox?.close().catch(warnCleanup))

  core.info(
    `Completed in ${result.steps} steps with ${result.toolCalls.length} tool calls`,
  )
  core.info(formatUsage(result.usage))

  const secrets = [apiKey, githubToken]
  await writeOutput({
    text: redactSecrets(result.text, secrets),
    json: result.json && redactSecrets(result.json, secrets),
    comment,
    githubToken,
  })
}

run().catch((error) => {
  core.setFailed(error instanceof Error ? error.message : String(error))
})
