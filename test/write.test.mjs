import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { promisify } from 'node:util'

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aca-write-')))
after(() => fs.rmSync(tmp, { recursive: true, force: true }))
process.env.RUNNER_TEMP = tmp

const { createWriteTools } = await import('../.test-build/tools/write-tools.js')
const { collectChanges, currentCommit } = await import('../.test-build/changes.js')

let count = 0
/** A committed repo, and the copy the model would work on. */
function setUp(files = {}) {
  const base = path.join(tmp, `case${count++}`)
  const repo = path.join(base, 'repo')
  const copy = path.join(base, 'copy')
  const all = { 'a.txt': 'one two one', 'src/b.txt': 'b', '.gitignore': 'ignored/\n', ...files }
  for (const [name, content] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true })
    fs.writeFileSync(path.join(repo, name), content)
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test',
    '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-qm', 'base')
  const makeCopy = () => fs.cpSync(repo, copy,
    { recursive: true, verbatimSymlinks: true, filter: (s) => path.basename(s) !== '.git' })
  makeCopy()
  const tools = createWriteTools(copy)
  const call = (name, args) => tools[name].execute(args, {})
  return { base, repo, copy, git, call, makeCopy }
}
const names = (list) => list.map((c) => c.path).sort()

test('files can be created, edited and deleted in the copy only', async () => {
  const { repo, copy, call } = setUp()
  await call('write_file', { path: 'new/deep/c.txt', content: 'c' })
  await call('edit_file', { path: 'a.txt', oldText: ' two ', newText: ' $& ' })
  await call('delete_file', { path: 'src/b.txt' })
  assert.equal(fs.readFileSync(path.join(copy, 'a.txt'), 'utf8'), 'one $& one')
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'one two one')

  const { changes, leftOut } = await collectChanges(repo, copy)
  assert.deepEqual(names(changes), ['a.txt', 'new/deep/c.txt', 'src/b.txt'])
  assert.equal(changes.find((c) => c.path === 'src/b.txt').content, null)
  assert.deepEqual(leftOut, [])
})

test('edits must match exactly once, in a text file', async () => {
  const { copy, call } = setUp()
  await assert.rejects(call('edit_file', { path: 'a.txt', oldText: 'one', newText: 'x' }), /more than once/)
  await assert.rejects(call('edit_file', { path: 'a.txt', oldText: 'nope', newText: 'x' }), /not found/)
  fs.writeFileSync(path.join(copy, 'bin'), Buffer.from([0xff, 0xfe, 0x41]))
  await assert.rejects(call('edit_file', { path: 'bin', oldText: 'A', newText: 'B' }))
})

test('writes cannot leave the copy, follow links, or touch git and workflows', async () => {
  const { base, copy, call } = setUp({ '.github/workflows/ci.yml': 'on: push' })
  fs.mkdirSync(path.join(base, 'outside'))
  fs.writeFileSync(path.join(base, 'outside', 'x.txt'), 'safe')
  fs.symlinkSync(path.join(base, 'outside'), path.join(copy, 'dir'))
  fs.symlinkSync(path.join(base, 'outside', 'x.txt'), path.join(copy, 'file'))
  fs.symlinkSync(path.join(base, 'outside', 'missing'), path.join(copy, 'dangling'))
  for (const p of ['../x', '/etc/x', '.', '', 'dir/x.txt', 'dir/new.txt', 'file', 'dangling', 'src',
    'a.txt/x', '.git/config', '.GIT/hooks/pre-commit', 'src/.git/config', 'gha-creds-1.json',
    '.github/workflows/ci.yml', '.github/workflows/new.yml', '.GitHub/Workflows/x.yml',
    'src/../.github/actions/a/action.yml']) {
    await assert.rejects(call('write_file', { path: p, content: 'bad' }), undefined, p)
    await assert.rejects(call('delete_file', { path: p }), undefined, p)
  }
  assert.deepEqual(fs.readdirSync(path.join(base, 'outside')), ['x.txt'])
  assert.equal(fs.readFileSync(path.join(base, 'outside', 'x.txt'), 'utf8'), 'safe')
})

test('only real changes are collected', async () => {
  const { repo, copy, makeCopy, git } = setUp({ '.github/workflows/ci.yml': 'on: push',
    '.gitattributes': '*.psd filter=lfs\n', 'run.sh': '#!/bin/sh\n' })
  // Made by earlier workflow steps
  fs.writeFileSync(path.join(repo, 'report.txt'), 'from a step')
  fs.writeFileSync(path.join(repo, 'src/b.txt'), 'changed by a step')
  makeCopy()
  assert.deepEqual(await collectChanges(repo, copy), { changes: [], leftOut: [] })

  // What a shell command could do, going around the write tools
  const put = (name, content) => {
    fs.mkdirSync(path.dirname(path.join(copy, name)), { recursive: true })
    fs.writeFileSync(path.join(copy, name), content)
  }
  put('ignored/x', 'x')
  put('.github/workflows/ci.yml', 'evil')
  put('gha-creds-1.json', 'CANARY')
  put('.git/hooks/pre-commit', 'evil')
  put('art.psd', 'big')
  put('ünï "x".txt', 'ok')
  fs.rmSync(path.join(copy, 'report.txt'))
  fs.chmodSync(path.join(copy, 'run.sh'), 0o755)
  const { changes, leftOut } = await collectChanges(repo, copy)
  assert.deepEqual(names(changes), ['run.sh', 'ünï "x".txt'])
  assert.equal(changes.find((c) => c.path === 'run.sh').executable, true)
  assert.deepEqual(names(leftOut), ['.github/workflows/ci.yml', 'art.psd', 'gha-creds-1.json'])
  assert.equal(await currentCommit(repo), git('rev-parse', 'HEAD'))
})

test('too many changes stop the run', async () => {
  const { repo, copy } = setUp()
  for (let i = 0; i < 301; i++) fs.writeFileSync(path.join(copy, `f${i}`), 'x')
  await assert.rejects(collectChanges(repo, copy), /Too many changes/)
})

test('a folder that is not a checkout is refused', async () => {
  await assert.rejects(currentCommit(tmp), /actions\/checkout/)
})

/** Run the published bundle against stand-ins for GitHub and the model. */
async function runBundle({ replies, compare = 'identical', prStatus = 201, tools = 'local-write', maxSteps = '15' }) {
  const { base, repo, git } = setUp({ 'icon.bin': Buffer.from([0xff, 0x00]) })
  const calls = []
  const toolResults = []
  let turn = 0
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const url = decodeURIComponent(req.url.split('?')[0])
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (url === '/v1/chat/completions') {
      const input = JSON.parse(body)
      toolResults.push(...input.messages.filter((m) => m.role === 'tool').map((m) => m.content))
      const reply = replies[turn++]
      const message = typeof reply === 'string'
        ? { role: 'assistant', content: reply }
        : { role: 'assistant', content: null, tool_calls: reply.map(([name, args], i) =>
            ({ id: `${turn}-${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) }
      return send(200, { id: 'x', object: 'chat.completion', created: 0, model: 'm',
        choices: [{ index: 0, message, finish_reason: typeof reply === 'string' ? 'stop' : 'tool_calls' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
    }
    const api = url.replace('/repos/me/app', '')
    calls.push({ api: `${req.method} ${api}`, body: body && JSON.parse(body) })
    if (api.startsWith('/compare/')) return send(200, { status: compare })
    if (api.startsWith('/git/commits/')) return send(200, { tree: { sha: 'basetree' } })
    if (api === '/git/blobs') return send(201, { sha: 'blobsha' })
    if (api === '/git/trees') return send(201, { sha: 'newtree' })
    if (api === '/git/commits') return send(201, { sha: 'abcdef1234567890' })
    if (api === '/git/refs') return send(201, {})
    if (api === '/pulls') return send(prStatus, prStatus === 201 ? { html_url: 'https://github.test/pr/9' } : { message: 'not permitted' })
    send(404, {})
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const output = path.join(base, 'output')
  const temp = path.join(base, 'temp')
  fs.writeFileSync(output, '')
  fs.mkdirSync(temp)
  const at = `http://127.0.0.1:${server.address().port}`
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, RUNNER_TEMP: temp, GITHUB_WORKSPACE: repo,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'me/app', GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ID: '42', GITHUB_API_URL: at, GITHUB_OUTPUT: output, INPUT_PROMPT: 'p',
    INPUT_PROVIDER: 'openai-compatible', 'INPUT_BASE-URL': `${at}/v1`, INPUT_MODEL: 'm',
    'INPUT_API-KEY': 'fake-api-key', 'INPUT_GITHUB-TOKEN': 'fake-token', INPUT_COMMENT: 'false',
    INPUT_TOOLS: tools, 'INPUT_MAX-STEPS': maxSteps, 'INPUT_PR-TITLE': 'My title',
    'INPUT_ALLOW-GITHUB-WRITES': 'false', 'INPUT_ALLOW-SHELL-ON-UNTRUSTED-EVENTS': 'false' }
  let status = 0
  let stdout
  try {
    ({ stdout } = await promisify(execFile)(process.execPath, ['dist/index.js'], { env, timeout: 30_000 }))
  } catch (err) {
    ({ code: status, stdout } = err)
  } finally {
    server.close()
  }
  assert.deepEqual(fs.readdirSync(temp), [], 'the working copy is deleted')
  assert.equal(git('status', '--porcelain'), '', 'the checkout is untouched')
  const find = (api) => calls.find((c) => c.api === api)?.body
  return { status, stdout, calls, find, toolResults, head: git('rev-parse', 'HEAD'), output: fs.readFileSync(output, 'utf8') }
}

const change = [['write_file', { path: 'new.txt', content: 'hi' }]]

test('bundle opens a pull request with the changes', async () => {
  const r = await runBundle({ replies: [
    // Called in parallel: the second only works if it waits for the first
    [['write_file', { path: 'new.txt', content: 'first' }],
      ['edit_file', { path: 'new.txt', oldText: 'first', newText: 'second' }],
      ['delete_file', { path: 'src/b.txt' }]],
    'Done ![x](https://evil.test/?q=1)',
  ] })
  assert.equal(r.status, 0, r.stdout)
  assert.deepEqual(r.find('POST /git/trees'), { base_tree: 'basetree', tree: [
    { path: 'src/b.txt', mode: '100644', type: 'blob', sha: null },
    { path: 'new.txt', mode: '100644', type: 'blob', content: 'second' },
  ] })
  assert.deepEqual(r.find('POST /git/commits').parents, [r.head])
  assert.equal(r.find('POST /git/refs').ref, 'refs/heads/ai-code-action/42-abcdef12')
  const pr = r.find('POST /pulls')
  assert.deepEqual([pr.title, pr.base, pr.head], ['My title', 'main', 'ai-code-action/42-abcdef12'])
  assert.match(pr.body, /Done \\!\[x\]/)
  assert.doesNotMatch(pr.body, /reached a limit/)
  assert.match(r.output, /pull-request-url[^]*https:\/\/github\.test\/pr\/9/)
})

test('bundle opens nothing when nothing changed', async () => {
  const r = await runBundle({ replies: ['All good'] })
  assert.equal(r.status, 0, r.stdout)
  assert.match(r.stdout, /No changes to propose/)
  assert.deepEqual(r.calls, [])
})

test('bundle says when the model was cut off', async () => {
  const r = await runBundle({ replies: [change], maxSteps: '1' })
  assert.equal(r.status, 0, r.stdout)
  assert.match(r.find('POST /pulls').body, /may be incomplete/)
})

test('bundle publishes nothing from a commit outside the base branch', async () => {
  const r = await runBundle({ replies: [change, 'done'], compare: 'diverged' })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /not on the "main" branch/)
  assert.ok(!r.calls.some((c) => c.api.startsWith('POST')))
})

test('bundle publishes nothing that contains its secrets', async () => {
  const r = await runBundle({ replies: [[['write_file', { path: 'x', content: 'k=fake-api-key' }]], 'done'] })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /contains one of the action's secrets/)
  assert.deepEqual(r.calls, [])
})

test('bundle keeps the branch and explains when the pull request is refused', async () => {
  const r = await runBundle({ replies: [change, 'done'], prStatus: 403 })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /compare\/main\.\.\.ai-code-action\/42-abcdef12/)
  assert.match(r.stdout, /Allow GitHub Actions to create and approve/)
})
