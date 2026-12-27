import assert from 'node:assert/strict'
import http from 'node:http'
import { test } from 'node:test'
import { generateText, isStepCount, tool } from 'ai'
import { z } from 'zod'
import { parseBaseUrl, resolveModel } from '../.test-build/resolve-model.js'

test('base-url must be encrypted or local, without extras', () => {
  assert.equal(parseBaseUrl('https://x.test/v1/'), 'https://x.test/v1')
  assert.equal(parseBaseUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1')
  for (const bad of ['http://x.test/v1', 'http://localhost.evil.test', 'ftp://localhost',
    'https://user:pass@x.test', 'https://x.test/?a=1', 'x.test/v1', 'file:///etc/passwd']) {
    assert.throws(() => parseBaseUrl(bad), /Invalid base-url/)
  }
})

test('base-url and openai-compatible must be used together', () => {
  assert.throws(() => resolveModel('openai-compatible', 'm', 'k'), /requires both/)
  assert.throws(() => resolveModel('openai-compatible', undefined, 'k', 'https://x.test'), /requires both/)
  assert.throws(() => resolveModel('openai', 'm', 'k', 'https://x.test'), /only works with/)
})

test('openai-compatible uses Chat Completions and handles tool calls', async () => {
  const requests = []
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) })
    const message = requests.length === 1
      ? { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function',
          function: { name: 'lookup', arguments: '{"q":"hi"}' } }] }
      : { role: 'assistant', content: 'done' }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'm',
      choices: [{ index: 0, message, finish_reason: requests.length === 1 ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { text, usage } = await generateText({
      model: resolveModel('openai-compatible', '@cf/test/model', 'key', `http://127.0.0.1:${server.address().port}/v1`),
      prompt: 'p',
      stopWhen: isStepCount(3),
      tools: { lookup: tool({ inputSchema: z.object({ q: z.string() }), execute: ({ q }) => `found ${q}` }) },
    })
    assert.equal(text, 'done')
    // Two requests of 1 input + 1 output token each
    assert.deepEqual([usage.inputTokens, usage.outputTokens, usage.totalTokens], [2, 2, 4])
  } finally {
    server.close()
  }
  assert.equal(requests.length, 2)
  assert.equal(requests[0].url, '/v1/chat/completions')
  assert.equal(requests[0].auth, 'Bearer key')
  assert.equal(requests[0].body.model, '@cf/test/model')
  assert.match(JSON.stringify(requests[1].body.messages), /found hi/)
})
