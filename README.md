# ai-code-action

> [!WARNING]
> **Not ready for production use.** This project is pre-release and still being hardened. The `@v1` tag used in the examples has not been published yet.

A multi-provider GitHub Action that gives any LLM agentic tool use over your repository. Read files, explore code, analyze PRs, and post comments — with Anthropic, OpenAI, Google, Mistral, or 40+ providers via Vercel AI Gateway.

## Why this exists

The simplest AI GitHub Actions ask one question and get one answer. If the model needs to see your code, you have to paste it into the prompt.

**Agentic tool use** changes that. The model can read your files, browse the PR diff, search the codebase, and keep going until it has enough context to give a useful answer.

This action does that in a single workflow step, with a choice of providers and no app to install. It is read-only by default. When you need it to act, [opt in to GitHub writes](#events) such as comments, labels, and reviews, so one action can cover both. It can also return JSON that matches [a schema you provide](#structured-output) for later steps to use.

### Alternatives

Several other projects also give a model access to your repository. Many do more than this one:

| Project | Models | Explores your repo | Consider it when |
|---------|--------|:-:|------------------|
| **ai-code-action** | Anthropic, OpenAI, Google, Mistral, Vercel AI Gateway, and OpenAI-compatible services | yes | You want one small step that is read-only by default, with optional GitHub writes, pull requests, and JSON output |
| [GitHub Agentic Workflows](https://github.com/github/gh-aw) | Copilot, Claude, Codex, and other engines | yes | You want GitHub's own option, with sandboxing and separately validated writes |
| [OpenCode](https://opencode.ai/docs/github) | Multiple providers | yes | You want an agent that also writes code and opens PRs |
| [Deep Agent Action](https://github.com/dipjyotimetia/deep-agent-action) | Eight providers, including OpenAI-compatible endpoints | yes | You want a coding agent with approval steps and spending caps |
| [claude-code-action](https://github.com/anthropics/claude-code-action) | Claude | yes | You use Claude and want the full Claude Code toolset |
| [vercel/ai-action](https://github.com/vercel/ai-action) | Vercel AI Gateway | no | One prompt and one answer is enough |

*Last checked December 2026. These projects change quickly, so check their docs for current features.*

## Quick start

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: anthropic
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    prompt: "Review this PR for correctness bugs and suggest improvements"
```

## Providers

### Anthropic (default)

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: anthropic
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    prompt: "Review this PR"
```

Default model: `claude-sonnet-4-6`

### OpenAI

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: openai
    api-key: ${{ secrets.OPENAI_API_KEY }}
    model: gpt-4.1
    prompt: "Review this PR"
```

Default model: `gpt-4.1`

### Google Gemini

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: google
    api-key: ${{ secrets.GOOGLE_API_KEY }}
    model: gemini-2.5-pro
    prompt: "Review this PR"
```

Default model: `gemini-2.5-flash`

### Mistral

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: mistral
    api-key: ${{ secrets.MISTRAL_API_KEY }}
    prompt: "Review this PR"
```

Default model: `mistral-large-latest`

### Vercel AI Gateway (40+ providers)

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: gateway
    api-key: ${{ secrets.AI_GATEWAY_KEY }}
    model: anthropic/claude-sonnet-4-6
    prompt: "Review this PR"
```

### OpenAI-compatible services

Use any service with an OpenAI-compatible Chat Completions API by setting `base-url` and `model`. For example, with [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/):

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: openai-compatible
    base-url: https://api.cloudflare.com/client/v4/accounts/${{ secrets.CLOUDFLARE_ACCOUNT_ID }}/ai/v1
    api-key: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    model: "@cf/google/gemma-4-26b-a4b-it"
    prompt: "Review this PR"
```

Choose a model that supports function calling, because the action relies on tools. Your code and API key are sent to this address, so only use a service you trust. It must use `https`, except on `localhost`.

## Presets

Presets control which GitHub API tools the LLM can use. Powered by [@github-tools/sdk](https://github.com/vercel-labs/github-tools).

| Preset | Tools | Use case |
|--------|-------|----------|
| `code-review` (default) | PRs, commits, file content, comments | PR review and feedback |
| `issue-triage` | Issues, labels, search | Labeling and prioritizing issues |
| `repo-explorer` | All read-only tools | Exploring and understanding repos |
| `ci-ops` | Workflows, runs, jobs | CI/CD monitoring and management |
| `maintainer` | All supported tools | Full repository management |

By default, GitHub write tools (creating comments, issues, merging PRs, etc.) are excluded from the tool set entirely — the model can't see or call them. Set `allow-github-writes: true` to include them, subject to the [limits below](#events).

Every GitHub tool is limited to the repository the workflow runs in. Tools that reach beyond it (gists, forking, creating or searching repositories) are not available, even with a broader token.

## Local tools

Add local file access, file changes, and shell execution with the `tools` input:

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: anthropic
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    tools: local-files
    prompt: "Read the test files and suggest missing test cases"
```

| Flag | Tools added | Description |
|------|-------------|-------------|
| `local-files` | `read_file`, `list_directory`, `search_files` | Read and search the checked-out repo |
| `local-write` | The above, plus `write_file`, `edit_file`, `delete_file` | Change files and [open a pull request](#file-changes) |
| `shell` | `run_command` | Run commands (tests, linters, builds) in a [Docker sandbox](#shell-tool) |

Combine them: `tools: local-write,shell`

## Security

Pull requests, issues, and comments can contain text written to manipulate the model (prompt injection). No prompt wording reliably prevents that, so this action limits what a manipulated model can do.

### Events

| Event | Shell | File changes (`local-write`) | GitHub writes (with `allow-github-writes: true`) |
|-------|-------|------------------------------|--------------------------------------------------|
| `workflow_dispatch`, `schedule`, `push` | Allowed | Allowed | All supported writes |
| `pull_request_target` | Action refuses to run | Action refuses to run | Action refuses to run |
| Everything else | Needs `allow-shell-on-untrusted-events: true` | Never | Comments, labels, issues, and non-approving reviews only |

Be equally careful with other triggers that have access to secrets, such as `issue_comment` and `workflow_run`. Don't check out a stranger's PR branch in those workflows.

### Prompt input

PR content is passed to the model as marked, untrusted data, separate from your `prompt`. Don't paste untrusted values such as `${{ github.event.comment.body }}` into `prompt` or `system`: the model would treat them as your instructions.

### Local file tools

File tools can't leave the workspace, including through symlinks, and can't read `.git` or Google Cloud credential files. They can read everything else in the workspace, so don't write secrets to files there. Use `persist-credentials: false` with `actions/checkout` so the GitHub token isn't kept on disk.

### File changes

With `local-write`, the model edits a temporary copy of the repo. When it finishes, the action puts the changes in a new branch and opens a pull request for you to review. The model never runs git or touches your checkout. If nothing changed, no pull request is opened.

To use it:

1. Check out the repo first, on the branch the workflow runs on
2. Give the job `contents: write` and `pull-requests: write`
3. Turn on **Allow GitHub Actions to create and approve pull requests** under Settings > Actions > General

These changes are left out, and listed in the pull request:

- Files in `.github/workflows` and `.github/actions`, because a changed workflow could run with your secrets before anyone reviews it
- Google Cloud credential files
- New or changed links
- Files that use a git filter, such as Git LFS

Files ignored by `.gitignore` are never included. A run can change up to 300 files and 5 MB.

Use the default `github-token`. GitHub doesn't start push or pull request workflows for branches made with it, so your CI won't run on the pull request until someone acts on it, such as by closing and reopening it. A personal access token would start those workflows straight away, running code the model wrote before anyone has seen it.

A model can still write bad or harmful code, so review these pull requests as you would a stranger's. Each run opens a new one, so scheduled workflows can build up several.

### Shell tool

Each command runs in a new Docker container, never directly on the runner:

- No network access
- A copy of the repo, without `.git` or Google Cloud credential files. Changes carry over between commands and are shared with the file tools. They are deleted at the end, unless `local-write` puts them in a pull request
- No access to the action's API key, GitHub token, environment, or processes
- A non-root user with no Linux capabilities and a read-only system
- Limits of 60 seconds, 2 CPUs, 2 GB of memory, and 256 processes

Set `shell-image` to an image with bash and the tools you need. Tools installed on the runner aren't available inside it. Install dependencies in an earlier step, because commands can't download anything.

The shell tool needs Docker, Linux containers, and a non-root runner user, as on GitHub's Ubuntu runners. If they're missing, the action stops instead of running commands unprotected. Jobs that use `container:` aren't supported.

Containers share the host's kernel, so this is strong isolation but not a guarantee. Prefer GitHub-hosted runners, which are discarded after each job. Command output still goes to the model and can appear in comments.

### Published output

The API key and GitHub token are removed from outputs and comments, and images are turned into links. This is a backstop: a model could still encode a secret in another form. Give the token the fewest permissions you can.

### Cost

`max-steps` and `max-total-tokens` limit each run. The token limit is checked between steps, so the last step can go over it. It relies on the token counts your provider reports. Each completed run logs its totals. Set a spending limit with your provider too.

## Structured output

Pass a JSON Schema to get structured output:

```yaml
- uses: owenbush/ai-code-action@v1
  with:
    provider: anthropic
    api-key: ${{ secrets.ANTHROPIC_API_KEY }}
    prompt: "Categorize the changes in this PR"
    comment: false
    schema: |
      {
        "type": "object",
        "properties": {
          "categories": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "name": { "type": "string" },
                "files": { "type": "array", "items": { "type": "string" } },
                "risk": { "enum": ["low", "medium", "high"] }
              }
            }
          }
        }
      }
  id: analysis
- run: echo "$ANALYSIS"
  env:
    ANALYSIS: ${{ steps.analysis.outputs.json }}
```

**Always pass outputs through `env`, as above.** Model output is untrusted, and putting `${{ steps.analysis.outputs.json }}` directly in `run` would let it execute commands.

## Examples

### PR review with local file context

```yaml
name: AI Review
on:
  pull_request:
    types: [opened, synchronize]

permissions:
  contents: read
  pull-requests: write

jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: owenbush/ai-code-action@v1
        with:
          provider: anthropic
          api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          tools: local-files
          prompt: |
            Review this PR. Focus on:
            - Correctness bugs
            - Security issues
            - Code quality

            Be concise. Only comment on things that matter.
```

### Issue triage

```yaml
name: Triage Issues
on:
  issues:
    types: [opened]

permissions:
  issues: write

jobs:
  triage:
    runs-on: ubuntu-latest
    steps:
      - uses: owenbush/ai-code-action@v1
        with:
          provider: openai
          api-key: ${{ secrets.OPENAI_API_KEY }}
          model: gpt-4.1-mini
          preset: issue-triage
          allow-github-writes: true
          comment: false
          prompt: "Label and prioritize this issue based on the repository context"
```

### Run tests and analyze failures (non-PR event)

```yaml
name: Test Analysis
on:
  workflow_dispatch:

jobs:
  analyze:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - run: npm ci
      - uses: owenbush/ai-code-action@v1
        with:
          provider: anthropic
          api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          tools: local-files,shell
          shell-image: node:24
          max-steps: 25
          comment: false
          prompt: "Run the test suite and analyze any failures. Suggest fixes."
```

### Fix lint errors and open a pull request

```yaml
name: Fix Lint Errors
on:
  workflow_dispatch:

permissions:
  contents: write
  pull-requests: write

jobs:
  fix:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - run: npm ci
      - uses: owenbush/ai-code-action@v1
        with:
          provider: anthropic
          api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          tools: local-write,shell
          pr-title: Fix lint errors
          prompt: "Run npm run lint, fix the errors in src/, and run it again to check. Summarize what you changed."
```

## Inputs

| Input | Required | Default | Description |
|-------|:--------:|---------|-------------|
| `prompt` | yes | — | The task for the LLM |
| `provider` | | `anthropic` | `anthropic`, `openai`, `google`, `mistral`, `gateway`, `openai-compatible` |
| `api-key` | yes | — | Provider API key |
| `model` | | provider default | Model identifier |
| `base-url` | | — | API address, for `openai-compatible` only |
| `system` | | built-in | System prompt override |
| `preset` | | `code-review` | GitHub tools preset |
| `tools` | | — | `local-files`, `local-write`, `shell` (comma-separated) |
| `pr-title` | | `Changes from AI Code Action` | Title of the pull request `local-write` opens |
| `shell-image` | | `node:24` | Docker image for the shell tool |
| `max-steps` | | `15` | Maximum agentic loop iterations (1-100) |
| `comment` | | `true` | Post result as PR comment |
| `max-total-tokens` | | `500000` | Stop the loop after this many tokens |
| `schema` | | — | JSON Schema for structured output |
| `github-token` | | `${{ github.token }}` | GitHub token |
| `allow-github-writes` | | `false` | Allow model-initiated GitHub API writes |
| `allow-shell-on-untrusted-events` | | `false` | Allow shell on events strangers can influence |

## Outputs

| Output | Description |
|--------|-------------|
| `text` | The LLM's final text response |
| `json` | Structured output (when `schema` is provided) |
| `pull-request-url` | Link to the pull request `local-write` opened, if anything changed |

## How it works

1. Reads action inputs and resolves the LLM provider/model via [Vercel AI SDK](https://ai-sdk.dev)
2. Assembles tools from [@github-tools/sdk](https://github.com/vercel-labs/github-tools) presets + optional local tools
3. On pull requests, adds the description, the changed files, and up to 30,000 characters of diffs to the prompt. Lockfiles and build output (`dist/`, source maps, minified files) are listed without their diffs
4. Runs an agentic loop (`generateText` with `stopWhen`) — the LLM calls tools iteratively until it has enough context
5. Posts the response as a PR comment (updates existing comment on re-runs) and sets action outputs
6. With `local-write`, opens a pull request with any file changes

## License

MIT
