import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildKnowledgeIndex,
  findRelevantContext,
  indexKnowledgeSources,
  searchKnowledgeIndex
} from '../src/main/contextService.js'
import { createPartnerKnowledge } from '../src/main/partnerKnowledge.js'

function setup({ terms = 'cessao rubicon', obsidianFails = false } = {}) {
  const calls = { index: 0, obsidian: [], asked: [], states: [] }
  const knowledge = createPartnerKnowledge({
    buildIndex: async () => {
      calls.index += 1
      return { status: { files: 1, errors: [] } }
    },
    searchIndex: () => [{ path: '/p/cessao.js', content: 'codigo da cessao' }],
    loadObsidian: async () => ({ mcp: {}, cooldown: new Map() }),
    searchObsidian: async (query, { config }) => {
      calls.obsidian.push(query)
      if (obsidianFails) {
        config.cooldown.set('mcp', 1)
        return []
      }
      return [{ path: '/v/nota.md', content: 'nota da cessao' }]
    },
    onState: (state) => calls.states.push(state)
  })
  const run = () =>
    knowledge.answer(
      { message: 'Resolva', signal: new AbortController().signal },
      {
        system: 'RESPONDER',
        ask: async (request) => {
          calls.asked.push(request)
          return { text: request.system === 'RESPONDER' ? '42' : terms, provider: 'P' }
        }
      }
    )
  return { calls, knowledge, run }
}
const both = { useProjects: true, projectPaths: '/p', useObsidian: true, vaultPath: '/v' }

test('with no source on, there is one question to the AI and no search', async () => {
  const { calls, knowledge, run } = setup()
  knowledge.configure({ ...both, useProjects: false, useObsidian: false })
  assert.equal((await run()).text, '42')
  assert.equal(calls.asked.length, 1)
  assert.equal(calls.asked[0].message, 'Resolva')
  assert.equal(calls.index + calls.obsidian.length, 0)
})

test('only the folders, only Obsidian, or both', async () => {
  const onlyProjects = setup()
  onlyProjects.knowledge.configure({ ...both, useObsidian: false })
  assert.deepEqual((await onlyProjects.run()).sources, ['/p/cessao.js'])
  assert.equal(onlyProjects.calls.obsidian.length, 0)

  const onlyObsidian = setup()
  onlyObsidian.knowledge.configure({ ...both, useProjects: false })
  assert.deepEqual((await onlyObsidian.run()).sources, ['/v/nota.md'])
  assert.equal(onlyObsidian.calls.index, 0)
  assert.equal(onlyObsidian.calls.obsidian.at(-1), 'cessao rubicon')

  const all = setup()
  all.knowledge.configure(both)
  assert.deepEqual((await all.run()).sources, ['/v/nota.md', '/p/cessao.js'])
  assert.match(all.calls.asked[1].message, /nota da cessao[\s\S]*codigo da cessao/)
})

test('a screen with nothing to solve is not searched', async () => {
  const { calls, knowledge, run } = setup({ terms: 'NADA_NOVO' })
  knowledge.configure({ ...both, useObsidian: false })
  assert.equal((await run()).text, 'NADA_NOVO')
  assert.equal(calls.asked.length, 1)
})

test('Obsidian not answering is reported and does not block the answer', async () => {
  const { calls, knowledge, run } = setup({ obsidianFails: true })
  knowledge.configure(both)
  const result = await run()
  assert.equal(result.text, '42')
  assert.deepEqual(result.sources, ['/p/cessao.js'])
  assert.match(result.notice, /sem a busca no Obsidian/)
  assert.equal(calls.states.filter(({ source }) => source === 'obsidian').at(-1).state, 'error')
})

test('changing one source does not prepare the other again', async () => {
  const { calls, knowledge } = setup()
  knowledge.configure(both)
  knowledge.configure({ ...both, useObsidian: false })
  knowledge.configure(both)
  assert.equal(calls.index, 1)
})

test("the partner's index does not touch the meeting's", async (t) => {
  const root = await fs.mkdtemp(join(tmpdir(), 'partner-index-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(join(root, 'a'))
  await fs.mkdir(join(root, 'b'))
  await fs.writeFile(join(root, 'a', 'reuniao.md'), 'averbacao da reuniao')
  await fs.writeFile(join(root, 'b', 'parceiro.md'), 'averbacao do parceiro')
  await indexKnowledgeSources({ projectPaths: join(root, 'a') })
  const index = await buildKnowledgeIndex({ projectPaths: join(root, 'b') })
  assert.equal(findRelevantContext('averbacao')[0].path, join(root, 'a', 'reuniao.md'))
  assert.equal(searchKnowledgeIndex(index, 'averbacao')[0].path, join(root, 'b', 'parceiro.md'))
})
