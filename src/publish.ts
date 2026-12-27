import * as core from '@actions/core'
import * as github from '@actions/github'
import type { ChangeSet } from './changes.js'
import { neutralizeImages } from './output.js'
import { redactSecrets } from './redact.js'

const MAX_BODY_CHARS = 50_000
const MAX_LISTED_LEFT_OUT = 50

export interface PublishOptions {
  set: ChangeSet
  /** The commit the changes were made on. */
  commit: string
  title: string
  text: string
  finished: boolean
  githubToken: string
  secrets: string[]
}

function buildBody({ set, text, finished, secrets }: PublishOptions, runUrl: string): string {
  const summary = neutralizeImages(redactSecrets(text, secrets)).slice(0, MAX_BODY_CHARS)
  const lines = [`> [!NOTE]`, `> An AI model made these changes in [this workflow run](${runUrl}). Review them before merging.`]
  if (!finished) {
    lines.push('', '> [!WARNING]', '> The model reached a limit before it finished, so the changes may be incomplete.')
  }
  lines.push('', summary || 'The model gave no summary.')
  if (set.leftOut.length) {
    lines.push('', '## Changes left out', '')
    // Code spans keep file names from adding links or mentions
    for (const { path, reason } of set.leftOut.slice(0, MAX_LISTED_LEFT_OUT)) {
      lines.push(`- \`${path.replace(/[`\r\n]/g, '?')}\`: ${reason}`)
    }
    const more = set.leftOut.length - MAX_LISTED_LEFT_OUT
    if (more > 0) lines.push(`- ... and ${more} more`)
  }
  return lines.join('\n')
}

/** The branch the pull request should merge into. */
async function getBaseBranch(octokit: ReturnType<typeof github.getOctokit>): Promise<string> {
  const branch = github.context.ref?.match(/^refs\/heads\/(.+)$/)?.[1]
  if (branch) return branch
  const { data } = await octokit.rest.repos.get(github.context.repo)
  return data.default_branch
}

/**
 * Propose the changes in a new pull request. Everything goes through GitHub's
 * API: no git command runs, so hooks and git config can't come into it.
 */
export async function publishChanges(options: PublishOptions): Promise<string> {
  const { set, commit, title, githubToken, secrets } = options
  const octokit = github.getOctokit(githubToken)
  const { repo, serverUrl, runId } = github.context
  const repoUrl = `${serverUrl}/${repo.owner}/${repo.repo}`
  const runUrl = `${repoUrl}/actions/runs/${runId}`

  for (const { path, content } of set.changes) {
    const text = content?.toString('latin1')
    if (text && redactSecrets(text, secrets) !== text) {
      throw new Error(`Not publishing: "${path}" contains one of the action's secrets`)
    }
  }

  const base = await getBaseBranch(octokit)
  // Otherwise the pull request would also include unrelated commits
  const { data: comparison } = await octokit.rest.repos.compareCommitsWithBasehead({
    ...repo,
    basehead: `${base}...${commit}`,
    per_page: 1,
  })
  if (comparison.status !== 'identical' && comparison.status !== 'behind') {
    throw new Error(`Not publishing: the checked-out commit is not on the "${base}" branch`)
  }

  const { data: parent } = await octokit.rest.git.getCommit({ ...repo, commit_sha: commit })
  const tree = []
  for (const { path, content, executable } of set.changes) {
    const entry = {
      path,
      mode: executable ? ('100755' as const) : ('100644' as const),
      type: 'blob' as const,
    }
    if (content === null) {
      tree.push({ ...entry, sha: null })
      continue
    }
    const text = content.toString('utf-8')
    if (Buffer.from(text, 'utf-8').equals(content)) {
      tree.push({ ...entry, content: text })
    } else {
      const { data: blob } = await octokit.rest.git.createBlob({
        ...repo,
        content: content.toString('base64'),
        encoding: 'base64',
      })
      tree.push({ ...entry, sha: blob.sha })
    }
  }

  const { data: newTree } = await octokit.rest.git.createTree({
    ...repo,
    base_tree: parent.tree.sha,
    tree,
  })
  const { data: newCommit } = await octokit.rest.git.createCommit({
    ...repo,
    message: `${title}\n\nMade by an AI model in ${runUrl}`,
    tree: newTree.sha,
    parents: [commit],
  })
  const branch = `ai-code-action/${runId}-${newCommit.sha.slice(0, 8)}`
  await octokit.rest.git.createRef({ ...repo, ref: `refs/heads/${branch}`, sha: newCommit.sha })

  try {
    const { data: pr } = await octokit.rest.pulls.create({
      ...repo,
      title,
      body: buildBody(options, runUrl),
      head: branch,
      base,
    })
    return pr.html_url
  } catch (err) {
    // Keep the branch: the work is done and someone can still open the PR
    core.error(`The changes are on the "${branch}" branch: ${repoUrl}/compare/${base}...${branch}?expand=1`)
    throw new Error(
      `Could not open the pull request: ${err instanceof Error ? err.message : err}. ` +
        'Check that the job has "pull-requests: write", and that "Allow GitHub Actions to create and ' +
        'approve pull requests" is on under Settings > Actions > General.',
    )
  }
}
