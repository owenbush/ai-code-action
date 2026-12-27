import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { formatChangedFiles, isGenerated } from '../.test-build/pr-diff.js'

const file = (filename, patch, extra) =>
  ({ filename, status: 'modified', additions: 1, deletions: 0, patch, ...extra })

test('generated files are recognised, similar names are not', () => {
  for (const f of ['dist/index.js', 'packages/a/dist/x.js', 'a.map', 'a.min.js',
    'package-lock.json', 'web/yarn.lock', 'composer.lock']) assert.ok(isGenerated(f), f)
  for (const f of ['src/dist.ts', 'distance/a.ts', 'src/map.ts', 'types/a.d.ts',
    'package.json', 'my-package-lock.json.ts']) assert.ok(!isGenerated(f), f)
})

test('generated and binary files are listed without a diff', () => {
  const out = formatChangedFiles([
    file('dist/index.js', '+BUNDLE'), file('logo.png', undefined), file('src/a.ts', '+real'),
    file('new.ts', '+moved', { status: 'renamed', previous_filename: 'old.ts' }),
  ])
  assert.doesNotMatch(out, /BUNDLE/)
  assert.match(out, /- modified: dist\/index\.js \+1 -0 \[diff not shown: generated file\]/)
  assert.match(out, /logo\.png \+1 -0 \[diff not available\]/)
  assert.match(out, /- modified: src\/a\.ts \+1 -0\n/)
  assert.match(out, /### src\/a\.ts\n\+real/)
  assert.match(out, /- renamed: new\.ts \(was old\.ts\)/)
})

test('diffs stop at the limit, on a whole line, and say so', () => {
  const out = formatChangedFiles(
    [file('a', '+1'), file('b', '+one\n+two\n+three'), file('c', '+x')], 25)
  assert.ok(out.endsWith('## Diffs\n### a\n+1\n### b\n+one\n+two'), out)
  assert.match(out, /: b \+1 -0 \[diff cut short\]/)
  assert.match(out, /: c \+1 -0 \[diff not shown: out of space\]/)
})

test('a diff that exactly fits is not marked as cut', () => {
  assert.doesNotMatch(formatChangedFiles([file('a', '+1')], '### a\n+1'.length), /\[/)
})

test('a long file list is shortened but still counted', () => {
  const files = Array.from({ length: 5 }, (_, i) => file(`f${i}`, '+x'))
  const out = formatChangedFiles(files, 1000, 3)
  assert.match(out, /## Changed files \(5\)/)
  assert.match(out, /- modified: f2 .*\n- \.\.\. and 2 more files\n/)
  assert.doesNotMatch(out, /- modified: f3/)
})

test('bundle sends every page of changed files to the model', async () => {
  const files = [
    ...Array.from({ length: 100 }, (_, i) => file(`src/f${i}.ts`, `+line${i}`)),
    file('dist/index.js', '+BUNDLE'), file('src/last.ts', '+LAST_FILE'),
  ]
  let sent
  // Stands in for both the GitHub API and the model provider
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const { port } = server.address()
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    res.setHeader('content-type', 'application/json')
    if (url.pathname === '/repos/me/app/pulls/7/files') {
      const page = Number(url.searchParams.get('page') ?? 1)
      if (page === 1) res.setHeader('link', `<http://127.0.0.1:${port}${url.pathname}?per_page=100&page=2>; rel="next"`)
      return res.end(JSON.stringify(files.slice((page - 1) * 100, page * 100)))
    }
    if (url.pathname === '/v1/chat/completions') {
      sent = JSON.parse(body).messages
      return res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'm',
        choices: [{ index: 0, message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }))
    }
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-diff-'))
  try {
    const event = path.join(dir, 'event.json')
    fs.writeFileSync(event, JSON.stringify({ pull_request:
      { number: 7, title: 'T', body: 'B', head: { ref: 'h' }, base: { ref: 'main' } } }))
    const base = `http://127.0.0.1:${server.address().port}`
    const env = { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event,
      GITHUB_REPOSITORY: 'me/app', GITHUB_API_URL: base, 'INPUT_PROMPT': 'Review',
      'INPUT_PROVIDER': 'openai-compatible', 'INPUT_BASE-URL': `${base}/v1`, 'INPUT_MODEL': 'm',
      'INPUT_API-KEY': 'fake-api-key', 'INPUT_GITHUB-TOKEN': 'fake-token', 'INPUT_COMMENT': 'false',
      'INPUT_ALLOW-GITHUB-WRITES': 'false', 'INPUT_ALLOW-SHELL-ON-UNTRUSTED-EVENTS': 'false' }
    const { stdout } = await promisify(execFile)(process.execPath, ['dist/index.js'], { env, timeout: 20_000 })
    assert.match(stdout, /Tokens: 1 input, 1 output, 2 total/)
    assert.doesNotMatch(stdout, /::warning/)
  } finally {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const prompt = JSON.stringify(sent.filter((m) => m.role === 'user'))
  assert.match(prompt, /Changed files \(102\)/)
  assert.match(prompt, /LAST_FILE/)
  assert.match(prompt, /dist\/index\.js \+1 -0 \[diff not shown: generated file\]/)
  assert.doesNotMatch(prompt, /BUNDLE/)
})
