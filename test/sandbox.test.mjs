import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'

// Inside the repo because Docker on macOS may only share the home folder
const tmp = fs.mkdtempSync(path.join(import.meta.dirname, '../.test-build/sandbox-'))
const ws = path.join(tmp, 'ws')
const runnerTemp = path.join(tmp, 'runner')
fs.mkdirSync(path.join(ws, '.git'), { recursive: true })
fs.mkdirSync(runnerTemp)
fs.writeFileSync(path.join(tmp, 'secret.txt'), 'CANARY')
fs.writeFileSync(path.join(ws, '.git', 'config'), 'CANARY')
fs.writeFileSync(path.join(ws, 'gha-creds-1.json'), 'CANARY')
fs.writeFileSync(path.join(ws, 'file.txt'), 'original')
fs.symlinkSync(path.join(tmp, 'secret.txt'), path.join(ws, 'link'))
process.env.GITHUB_WORKSPACE = ws
process.env.RUNNER_TEMP = runnerTemp
process.env['INPUT_API-KEY'] = 'CANARY'

const { createSandbox, assertValidImage } = await import('../.test-build/sandbox.js')
const { createWorkCopy } = await import('../.test-build/work-copy.js')
const { collectChanges } = await import('../.test-build/changes.js')

test('image names cannot be docker options', () => {
  for (const bad of ['--privileged', '-v/:/host', '', 'a b', 'x;y']) {
    assert.throws(() => assertValidImage(bad))
  }
  for (const ok of ['node:24', 'ghcr.io/me/app:v1', 'node@sha256:abc']) {
    assert.doesNotThrow(() => assertValidImage(ok))
  }
})

const hasDocker = spawnSync('docker', ['version', '--format', '{{.Server.Os}}'], {
  encoding: 'utf8', timeout: 15_000,
}).stdout?.trim() === 'linux'
// CI sets REQUIRE_DOCKER so these can never be skipped there unnoticed
const skip = !hasDocker && !process.env.REQUIRE_DOCKER && 'Docker is not running'

const image = 'bash:5'
const copy = await createWorkCopy()
const sandbox = skip ? null : await createSandbox(copy, image, 20_000)
after(async () => {
  await sandbox?.close()
  await copy.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})
const check = (name, fn) => test(`sandbox: ${name}`, { skip }, fn)

check('runs commands and reports failures', async () => {
  assert.match(await sandbox.run('cat file.txt'), /Exit code: 0\nStdout:\noriginal/)
  assert.match(await sandbox.run('echo oops >&2; exit 3'), /Exit code: 3\nStderr:\noops/)
})

check('cannot see secrets', async () => {
  const out = await sandbox.run(
    'env; cat /proc/[0-9]*/environ | tr "\\0" "\\n"; ls -A; cat link .git/config gha-creds-1.json')
  assert.doesNotMatch(out, /CANARY|INPUT_|\.git\n/)
  assert.match(out, /file\.txt/)
})

check('has no network', async () => {
  assert.match(await sandbox.run('ls /sys/class/net'), /Stdout:\nlo\n$/)
  assert.doesNotMatch(await sandbox.run('wget -T 3 -q -O- http://1.1.1.1'), /Exit code: 0/)
})

check('has no privileges', async () => {
  const out = await sandbox.run(
    'id -u; grep -E "CapEff|CapBnd|NoNewPrivs" /proc/self/status; touch /etc/x; ls /var/run/docker.sock')
  assert.match(out, new RegExp(`Stdout:\n${process.getuid()}\n`))
  assert.match(out, /CapBnd:\s+0+\n/)
  assert.match(out, /CapEff:\s+0+\n/)
  assert.match(out, /NoNewPrivs:\s+1/)
  assert.match(out, /Read-only file system/)
  assert.match(out, /docker\.sock: No such file/)
})

check('has resource limits', async () => {
  const out = await sandbox.run('cat /sys/fs/cgroup/pids.max /sys/fs/cgroup/memory.max')
  assert.match(out, /256\n2147483648/)
})

check('keeps changes between commands, but away from the real repo', async () => {
  await sandbox.run('echo changed > file.txt; echo x > new.txt; rm link')
  assert.match(await sandbox.run('cat file.txt new.txt'), /changed\nx/)
  assert.equal(fs.readFileSync(path.join(ws, 'file.txt'), 'utf8'), 'original')
  assert.ok(!fs.existsSync(path.join(ws, 'new.txt')))
  assert.ok(fs.lstatSync(path.join(ws, 'link')).isSymbolicLink())
})

const containers = () => execFileSync('docker',
  ['ps', '-aq', '--filter', 'name=ai-code-action-'], { encoding: 'utf8' }).trim()

check('stops and removes containers that run too long or print too much', async () => {
  const quick = await createSandbox(copy, image, 3_000)
  try {
    assert.match(await quick.run('sleep 60'), /timed out/)
    assert.match(await quick.run('yes'), /too much output/)
    assert.equal(containers(), '')
  } finally {
    await quick.close()
  }
})

check('fails at startup when the image has no bash', async () => {
  const before = fs.readdirSync(runnerTemp).length
  await assert.rejects(createSandbox(copy, 'busybox:1'), /could not start/)
  assert.equal(fs.readdirSync(runnerTemp).length, before)
})

test('closing the working copy deletes it', async () => {
  const before = fs.readdirSync(runnerTemp).length
  const extra = await createWorkCopy()
  assert.equal(fs.readdirSync(runnerTemp).length, before + 1)
  await extra.close()
  assert.equal(fs.readdirSync(runnerTemp).length, before)
})

check('command changes are collected, but never files outside the copy', async () => {
  // A real checkout, next to a folder holding a secret
  const repo = path.join(tmp, 'repo')
  const outside = path.join(tmp, 'outside')
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true })
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'a.txt'), 'CANARY')
  fs.writeFileSync(path.join(repo, 'src', 'a.txt'), 'a')
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b')
  const git = (...args) => execFileSync('git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', ...args], { cwd: repo })
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'base')

  const work = path.join(tmp, 'work')
  fs.cpSync(repo, work, { recursive: true, filter: (s) => path.basename(s) !== '.git' })
  const box = await createSandbox({ ...copy, dir: work }, image, 20_000)
  assert.match(await box.run(`echo fixed > b.txt; rm -r src; ln -s ${outside} src; ln -s ${outside}/a.txt new; mkfifo pipe`),
    /Exit code: 0/)
  // Prove the trap works: on the host, this path now leads to the secret
  assert.equal(fs.readFileSync(path.join(work, 'src', 'a.txt'), 'utf8'), 'CANARY')

  const { changes, leftOut } = await collectChanges(repo, work)
  assert.deepEqual(changes.map((c) => [c.path, c.content.toString()]), [['b.txt', 'fixed\n']])
  assert.deepEqual(leftOut.map((l) => l.path).sort(), ['new', 'src', 'src/a.txt'])
})
