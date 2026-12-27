/** The fields used from GitHub's "list pull request files" response. */
export interface ChangedFile {
  filename: string
  previous_filename?: string
  status: string
  additions: number
  deletions: number
  /** Missing for binary files and very large diffs. */
  patch?: string
}

const MAX_DIFF_CHARS = 30_000
const MAX_LISTED_FILES = 300

/** Build output and lockfiles: they use up the space without helping a review. */
const GENERATED = [
  /(^|\/)dist\//,
  /\.map$/,
  /\.min\.(js|css)$/,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock)$/,
]

export function isGenerated(filename: string): boolean {
  return GENERATED.some((pattern) => pattern.test(filename))
}

/**
 * List every changed file, then as many diffs as fit. Any file without a full
 * diff says so in the list, so nothing is hidden from the model silently.
 */
export function formatChangedFiles(
  files: ChangedFile[],
  maxChars = MAX_DIFF_CHARS,
  maxListed = MAX_LISTED_FILES,
): string {
  const diffs: string[] = []
  const list: string[] = []
  let left = maxChars

  for (const file of files) {
    let note = ''
    if (isGenerated(file.filename)) {
      note = 'diff not shown: generated file'
    } else if (file.patch === undefined) {
      note = 'diff not available'
    } else {
      const diff = `### ${file.filename}\n${file.patch}`
      if (diff.length <= left) {
        diffs.push(diff)
        left -= diff.length
      } else {
        // Cut at a line break, and start no more diffs after this one
        const end = diff.lastIndexOf('\n', left)
        const cut = end > file.filename.length + 4
        if (cut) diffs.push(diff.slice(0, end))
        note = cut ? 'diff cut short' : 'diff not shown: out of space'
        left = 0
      }
    }

    const from = file.previous_filename ? ` (was ${file.previous_filename})` : ''
    list.push(
      `- ${file.status}: ${file.filename}${from} +${file.additions} -${file.deletions}` +
        (note && ` [${note}]`),
    )
  }

  const unlisted = list.length - maxListed
  if (unlisted > 0) list.splice(maxListed, unlisted, `- ... and ${unlisted} more files`)

  return [
    `## Changed files (${files.length})`,
    ...list,
    '',
    '## Diffs',
    ...(diffs.length ? diffs : ['None shown.']),
  ].join('\n')
}
