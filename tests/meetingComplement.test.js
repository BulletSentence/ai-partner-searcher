import assert from 'node:assert/strict'
import test from 'node:test'
import { complementAnswer } from '../src/main/meetingComplement.js'

const note = (path) => ({ path, content: `conteudo de ${path}` })

async function run({ reply = 'O prazo é dia 5.', excerpts = [note('/v/b.md')], ...rest } = {}) {
  const events = []
  const asked = []
  const result = await complementAnswer({
    question: 'Qual o prazo?',
    answered: Promise.resolve('Sai esta semana.'),
    found: Promise.resolve(excerpts),
    localSources: ['/v/a.md'],
    ask: async (request) => {
      asked.push(request)
      request.onAttempt()
      request.onDelta(reply)
      return { text: reply, provider: 'P' }
    },
    emit: (event) => events.push(event),
    signal: new AbortController().signal,
    ...rest
  })
  return { events, asked, result, states: events.map(({ state }) => state) }
}

test('adds what Obsidian found, knowing the first answer', async () => {
  const { asked, result, states } = await run()
  assert.deepEqual(states, ['searching', 'writing', 'delta', 'done'])
  assert.deepEqual(result.sources, ['/v/b.md'])
  assert.match(asked[0].message, /Sai esta semana\./)
})

test('notes the first answer already used do not cost another question', async () => {
  const { asked, result, states } = await run({ excerpts: [note('/v/a.md')] })
  assert.equal(result, null)
  assert.equal(asked.length, 0)
  assert.deepEqual(states, ['searching', 'none'])
})

test('nothing to add never shows text', async () => {
  const { result, states } = await run({ reply: 'NADA_NOVO' })
  assert.equal(result, null)
  assert.deepEqual(states, ['searching', 'writing', 'none'])
})

test('without a first answer, or after a failure, there is no complement', async () => {
  assert.equal((await run({ answered: Promise.resolve('') })).asked.length, 0)
  const failed = await run({
    ask: async () => {
      throw new Error('sem rede')
    }
  })
  assert.equal(failed.result, null)
  assert.equal(failed.states.at(-1), 'none')
})

test('a new question cancels the complement in progress', async () => {
  const controller = new AbortController()
  const { result, states } = await run({
    signal: controller.signal,
    ask: async () => {
      controller.abort()
      return { text: 'tarde demais', provider: 'P' }
    }
  })
  assert.equal(result, null)
  assert.deepEqual(states, ['searching'])
})
