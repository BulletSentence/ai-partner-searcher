import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { listModels } from '../src/main/aiProviders.js'
import { checkHarness, harnessProblem, searchHarness } from '../src/main/harnessSearch.js'
import {
  checkProviders,
  classifyProviderError,
  createServiceHealth
} from '../src/main/serviceHealth.js'

const openai = { provider: 'openai', model: 'gpt-x', apiKey: 'k' }
const gemini = { provider: 'gemini', model: 'gemini-x', apiKey: 'k' }
const kindOf = (error, target = openai) => classifyProviderError(error, target).kind

test('names the cause of a provider failure as the SDKs report it', () => {
  assert.equal(kindOf({ status: 401, message: 'Incorrect API key' }), 'auth')
  assert.equal(kindOf({ status: 400, message: 'API key not valid. Please pass' }, gemini), 'auth')
  assert.equal(kindOf({ status: 429, code: 'insufficient_quota' }), 'quota')
  assert.equal(kindOf({ status: 400, message: 'Your credit balance is too low' }), 'quota')
  assert.equal(kindOf({ status: 429, message: 'Rate limit' }), 'rate')
  assert.equal(kindOf({ status: 404 }), 'model')
  assert.equal(kindOf({ status: 529 }), 'server')
  assert.equal(kindOf(new TypeError('fetch failed')), 'network')
  assert.equal(kindOf(new DOMException('x', 'TimeoutError')), 'timeout')
  class APIUserAbortError extends Error {}
  assert.equal(kindOf(new APIUserAbortError('Request was aborted.')), 'timeout')
})

test('checks the keys before use and says who answers instead', async () => {
  const fetchImpl = async (url) =>
    url.includes('openai')
      ? { ok: false, status: 401 }
      : {
          ok: true,
          status: 200,
          json: async () => ({
            models: [{ name: 'models/gemini-x', supportedGenerationMethods: ['generateContent'] }]
          })
        }
  const list = (provider, options) => listModels(provider, options, fetchImpl)
  const states = []
  const health = createServiceHealth({ onChange: (state) => states.push(state) })
  const state = health.set(await checkProviders([openai, gemini], { list }), null)
  assert.equal(state.canAnswer, true)
  assert.equal(state.answeringWith, 'Gemini')
  assert.match(state.problems[0], /OpenAI recusou a chave/)
  // The refused key goes last instead of delaying every answer.
  assert.deepEqual(health.order([openai, gemini]), [gemini, openai])

  const removed = await checkProviders([{ ...gemini, model: 'antigo' }], { list })
  assert.equal(removed[0].problem.kind, 'model')
  assert.equal(states.length, 1)
})

test('nothing configured, or a key refused in use, blocks; an answer clears it', () => {
  const health = createServiceHealth({ onChange: () => {} })
  assert.equal(health.set([], null).canAnswer, false)
  health.reportProvider('openai', classifyProviderError({ status: 401 }, openai))
  assert.equal(health.snapshot().canAnswer, false)
  health.reportProvider('openai', null)
  assert.deepEqual(health.snapshot().problems, [])
  // One slow answer is not a lasting problem.
  health.reportProvider('openai', classifyProviderError({ name: 'TimeoutError' }, openai))
  assert.equal(health.snapshot().canAnswer, true)
})

const configuration = (restUrl) => ({
  vault: '/v',
  selected: '/v',
  restUrl,
  apiKey: 'x',
  cooldown: new Map(),
  failures: new Map()
})

async function withServer(handler, run) {
  const server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  const close = () => {
    server.closeAllConnections()
    return new Promise((resolve) => server.close(resolve))
  }
  try {
    await run(url, close)
  } finally {
    if (server.listening) await close()
  }
}

test('tells a refused Obsidian key from Obsidian closed, slow or not connected', async () => {
  await withServer(
    (_request, response) => response.writeHead(401).end(),
    async (url, close) => {
      assert.equal((await checkHarness(configuration(url))).kind, 'auth')
      await close()
      assert.equal((await checkHarness(configuration(url))).kind, 'offline')
    }
  )
  await withServer(
    () => {},
    async (url) => {
      assert.equal((await checkHarness(configuration(url), { timeoutMs: 80 })).kind, 'timeout')
    }
  )
  assert.equal((await checkHarness(configuration(''))).kind, 'missing')
})

test('Obsidian with no matches is working, and recovers after being down', async () => {
  let status = 503
  await withServer(
    (_request, response) => response.writeHead(status).end('[]'),
    async (url) => {
      const config = configuration(url)
      await searchHarness('x', { config })
      assert.equal(harnessProblem(config).kind, 'error')
      status = 200
      config.cooldown.set('rest', Date.now() - 1)
      await searchHarness('x', { config })
      assert.equal(harnessProblem(config), null)
    }
  )
})
