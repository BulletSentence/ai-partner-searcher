import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { listClaudeCodeModels, streamClaudeCode } from '../src/main/claudeCode.js'
import { createProviderStore } from '../src/main/providerStore.js'
import { classifyProviderError } from '../src/main/serviceHealth.js'

const target = { provider: 'claudeCode', model: 'haiku' }
const history = [
  { role: 'user', content: 'primeira' },
  { role: 'model', content: 'resposta um' },
  {
    role: 'user',
    content: 'segunda',
    images: ['QUJD', 'REVG'].map((data) => ({ mimeType: 'image/jpeg', data }))
  }
]

/** Puts a stand-in for Claude Code in place; it records how it was called. */
async function fakeClaude(t, body) {
  const folder = await mkdtemp(join(tmpdir(), 'fake-claude-'))
  const path = join(folder, 'claude')
  const seen = join(folder, 'seen.json')
  await writeFile(
    path,
    `#!${process.execPath}
const fs = require('fs')
const args = process.argv.slice(2)
const say = (event) => console.log(JSON.stringify(event))
const text = (value) => say({ type: 'stream_event', event: { delta: { type: 'text_delta', text: value } } })
const input = args[0] === 'auth' ? '' : fs.readFileSync(0, 'utf8')
const systemAt = args.indexOf('--system-prompt-file') + 1
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, input, cwd: process.cwd(), key: process.env.ANTHROPIC_API_KEY || '', system: systemAt ? fs.readFileSync(args[systemAt], 'utf8') : '' }))
${body}
`
  )
  await chmod(path, 0o755)
  process.env.DATAWATCH_CLAUDE_PATH = path
  t.after(async () => {
    delete process.env.DATAWATCH_CLAUDE_PATH
    await rm(folder, { recursive: true, force: true })
  })
  return async () => JSON.parse(await readFile(seen, 'utf8'))
}

test('streams the answer, without the API key, tools or anything left behind', async (t) => {
  const seen = await fakeClaude(
    t,
    `text('Olá, '); text('mundo'); say({ type: 'result', is_error: false, result: 'Olá, mundo' }); setTimeout(() => {}, 3000)`
  )
  process.env.ANTHROPIC_API_KEY = 'sk-ant-nao-usar'
  t.after(() => delete process.env.ANTHROPIC_API_KEY)
  const deltas = []
  const started = Date.now()
  const text = await streamClaudeCode(target, 'regras', history, (delta) => deltas.push(delta))
  assert.equal(text, 'Olá, mundo')
  assert.deepEqual(deltas, ['Olá, ', 'mundo'])
  assert.ok(Date.now() - started < 2_500, 'does not wait for the program to close')

  const call = await seen()
  assert.equal(call.key, '')
  assert.equal(call.system, 'regras')
  assert.equal(call.args[call.args.indexOf('--tools') + 1], '')
  assert.ok(!call.args.join(' ').includes('segunda'), 'the question stays out of the process list')
  const [image, second, message] = JSON.parse(call.input).message.content
  assert.deepEqual([image.source.data, second.source.data], ['QUJD', 'REVG'])
  assert.match(message.text, /primeira[\s\S]*resposta um[\s\S]*segunda/)
  assert.equal(existsSync(call.cwd), false)
})

test('says when the plan ran out, the login expired or Claude Code is missing', async (t) => {
  const kindOf = async () => {
    try {
      await streamClaudeCode(target, 's', history)
      return 'ok'
    } catch (error) {
      return classifyProviderError(error, target).kind
    }
  }
  await fakeClaude(
    t,
    `say({ type: 'result', is_error: true, api_error_status: 429, result: "You've hit your session limit · resets 3pm" })`
  )
  assert.equal(await kindOf(), 'quota')
  await fakeClaude(
    t,
    `say({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' })`
  )
  assert.equal(await kindOf(), 'auth')
  await fakeClaude(t, `say({ loggedIn: false }); process.exit(1)`)
  await assert.rejects(listClaudeCodeModels(), /claude auth login/)
})

test('a cancelled question stops the program', async (t) => {
  await fakeClaude(t, `setTimeout(() => {}, 5000)`)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 200)
  const started = Date.now()
  await assert.rejects(streamClaudeCode(target, 's', history, null, controller.signal))
  assert.ok(Date.now() - started < 2_000)
})

test('the subscription answers first and the keys stay as the reserve', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'claude-store-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const store = createProviderStore({
    filePath: join(folder, 'p.bin'),
    encrypt: (text) => Buffer.from(text),
    decrypt: (buffer) => buffer.toString(),
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: 'gpt-6-luna' }] })
    })
  })
  await store.addKey('sk-' + 'a'.repeat(40))
  const order = async () => (await store.getAgentPlan()).map(({ provider }) => provider)

  await fakeClaude(t, `say({ loggedIn: false }); process.exit(1)`)
  await assert.rejects(store.configureClaudeCode({ enabled: true }))
  assert.deepEqual(await order(), ['openai'])

  await fakeClaude(t, `say({ loggedIn: true, authMethod: 'claude.ai' })`)
  await store.configureClaudeCode({ enabled: true })
  assert.deepEqual(await order(), ['claudeCode', 'openai'])
  await store.configureClaudeCode({ enabled: false })
  assert.deepEqual(await order(), ['openai'])
})
