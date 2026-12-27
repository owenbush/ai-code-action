import * as core from '@actions/core'
import * as github from '@actions/github'

const COMMENT_MARKER = '<!-- ai-code-action -->'

export interface OutputOptions {
  text: string
  json?: string
  comment: boolean
  githubToken: string
}

/** The account this token posts as, e.g. "github-actions[bot]". */
async function getOwnLogin(
  octokit: ReturnType<typeof github.getOctokit>,
): Promise<string> {
  try {
    const { viewer } = await octokit.graphql<{ viewer: { login: string } }>(
      '{ viewer { login } }',
    )
    return viewer.login
  } catch {
    return 'github-actions[bot]'
  }
}

/** Anyone can post a comment containing the marker, so check the author too. */
export function isOwnMarkerComment(
  comment: { body?: string; user: { login: string } | null },
  ownLogin: string,
): boolean {
  return (
    comment.user?.login === ownLogin &&
    comment.body?.startsWith(COMMENT_MARKER) === true
  )
}

/** Show images as links: loading one could send data to an outside server. */
export function neutralizeImages(markdown: string): string {
  return markdown.replace(/!\[/g, '\\![').replace(/<(?=\/?(img|picture|source|video|audio)\b)/gi, '&lt;')
}

async function findMarkerComment(
  octokit: ReturnType<typeof github.getOctokit>,
  owner: string,
  repo: string,
  issueNumber: number,
  ownLogin: string,
): Promise<number | null> {
  let page = 1
  while (true) {
    const { data: comments } = await octokit.rest.issues.listComments({
      owner,
      repo,
      issue_number: issueNumber,
      per_page: 100,
      page,
    })

    const existing = comments.find((c) => isOwnMarkerComment(c, ownLogin))
    if (existing) return existing.id

    if (comments.length < 100) return null
    page++
  }
}

export async function writeOutput(options: OutputOptions): Promise<void> {
  core.setOutput('text', options.text)

  if (options.json) {
    core.setOutput('json', options.json)
  }

  if (!options.comment) return

  const pr = github.context.payload.pull_request
  if (!pr) {
    core.info('Not a PR event — skipping comment')
    return
  }

  const octokit = github.getOctokit(options.githubToken)
  const { owner, repo } = github.context.repo
  const body = `${COMMENT_MARKER}\n${neutralizeImages(options.text)}`

  const existingId = await findMarkerComment(
    octokit,
    owner,
    repo,
    pr.number,
    await getOwnLogin(octokit),
  )

  if (existingId) {
    await octokit.rest.issues.updateComment({
      owner,
      repo,
      comment_id: existingId,
      body,
    })
    core.info(`Updated comment on PR #${pr.number}`)
  } else {
    await octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: pr.number,
      body,
    })
    core.info(`Posted comment on PR #${pr.number}`)
  }
}
