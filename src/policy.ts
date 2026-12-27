/**
 * Events only someone with write access can cause. Anything not listed here
 * (pull_request, issues, issue_comment, workflow_run, ...) may carry content
 * from strangers, so new or unknown events are untrusted by default.
 */
const TRUSTED_EVENTS = new Set(['workflow_dispatch', 'schedule', 'push'])

export function isTrustedEvent(eventName: string): boolean {
  return TRUSTED_EVENTS.has(eventName)
}

export function assertEventAllowed(eventName: string): void {
  if (eventName === 'pull_request_target') {
    throw new Error(
      'ai-code-action refuses to run on pull_request_target: it combines ' +
        'base-repo secrets with attacker-controlled PR content. Use pull_request instead.',
    )
  }
}

/** There is no opt-out: strangers must not be able to choose code changes. */
export function assertLocalWriteAllowed(eventName: string): void {
  if (isTrustedEvent(eventName)) return
  throw new Error(
    `The local-write tools are not available on "${eventName}" events because their content can be ` +
      `attacker-controlled. Use one of: ${[...TRUSTED_EVENTS].join(', ')}.`,
  )
}

export function assertShellAllowed(
  eventName: string,
  allowOnUntrusted: boolean,
): void {
  if (isTrustedEvent(eventName) || allowOnUntrusted) return
  throw new Error(
    `The shell tool is disabled on "${eventName}" events because their content can be ` +
      'attacker-controlled. Set allow-shell-on-untrusted-events: true to override if you understand the risk.',
  )
}
