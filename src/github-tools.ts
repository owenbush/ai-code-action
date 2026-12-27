import { createGithubTools } from '@github-tools/sdk'

export type Preset =
  | 'code-review'
  | 'issue-triage'
  | 'repo-explorer'
  | 'ci-ops'
  | 'maintainer'

/**
 * Allowlists are the security boundary: a tool added by a future SDK release
 * stays unavailable until it is reviewed and listed here. Account-wide tools
 * (gists, repository search/creation, forking) are left out on purpose
 * because they reach beyond the current repository.
 */
const READ_TOOLS = new Set([
  'getRepository', 'listBranches', 'getFileContent', 'listPullRequests',
  'getPullRequest', 'listPullRequestFiles', 'listPullRequestReviews',
  'listIssues', 'getIssue', 'listLabels', 'searchCode', 'listCommits',
  'getCommit', 'getBlame', 'listWorkflows', 'listWorkflowRuns',
  'getWorkflowRun', 'listWorkflowJobs',
])

/** Writes that stay available when strangers can influence the model. */
const LOW_IMPACT_WRITE_TOOLS = new Set([
  'addPullRequestComment', 'createPullRequestReview', 'createIssue',
  'addIssueComment', 'closeIssue', 'addLabels', 'removeLabel',
])

/** Writes that change code or run workflows: trusted events only. */
const HIGH_IMPACT_WRITE_TOOLS = new Set([
  'createBranch', 'createOrUpdateFile', 'createPullRequest',
  'mergePullRequest', 'triggerWorkflow', 'cancelWorkflowRun',
  'rerunWorkflowRun',
])

export interface GithubToolOptions {
  token: string
  preset: Preset
  allowWrites: boolean
  trustedEvent: boolean
  owner: string
  repo: string
}

export function isToolAllowed(
  name: string,
  { allowWrites, trustedEvent }: Pick<GithubToolOptions, 'allowWrites' | 'trustedEvent'>,
): boolean {
  if (READ_TOOLS.has(name)) return true
  if (!allowWrites) return false
  if (LOW_IMPACT_WRITE_TOOLS.has(name)) return true
  return trustedEvent && HIGH_IMPACT_WRITE_TOOLS.has(name)
}

/** Validate a call's arguments, returning the arguments to actually use. */
export function guardArgs(
  name: string,
  args: Record<string, any>,
  { owner, repo, trustedEvent }: Pick<GithubToolOptions, 'owner' | 'repo' | 'trustedEvent'>,
): Record<string, any> {
  if (name === 'searchCode') {
    const query = String(args.query ?? '')
    if (/\b(repo|org|user|enterprise):|\bOR\b/i.test(query)) {
      throw new Error(
        'searchCode is limited to the current repository: remove repo:, org:, user:, enterprise: and OR from the query',
      )
    }
    return { ...args, query: `${query} repo:${owner}/${repo}` }
  }

  if (
    String(args.owner).toLowerCase() !== owner.toLowerCase() ||
    String(args.repo).toLowerCase() !== repo.toLowerCase()
  ) {
    throw new Error(`${name} is limited to ${owner}/${repo}`)
  }

  if (
    name === 'createPullRequestReview' &&
    args.event === 'APPROVE' &&
    !trustedEvent
  ) {
    throw new Error('Approving pull requests is not allowed on this event')
  }
  return args
}

export function resolveGithubTools(
  options: GithubToolOptions,
): Record<string, any> {
  // Writes are opted into with allow-github-writes. A workflow has nobody to
  // answer the SDK's approval prompt, so leaving it on would block every write.
  const all = createGithubTools({
    token: options.token,
    preset: options.preset,
    requireApproval: false,
  })

  const tools: Record<string, any> = {}
  for (const [name, original] of Object.entries(all) as [string, any][]) {
    if (!isToolAllowed(name, options)) continue
    tools[name] = {
      ...original,
      execute: (args: Record<string, any>, context: unknown) =>
        original.execute(guardArgs(name, args, options), context),
    }
  }
  return tools
}
