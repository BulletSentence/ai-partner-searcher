import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_COLLECTED,
  NOTHING_TO_ANSWER,
  createDeltaGate,
  createPartnerSession,
  screenChanged
} from '../src/main/partnerSession.js'

const flush = () => new Promise((resolve) => setTimeout(resolve, 5))
const screenOf = (value) => new Array(1_000).fill(value)

function setup(t, reply) {
  const events = []
  const requests = []
  const context = { signature: screenOf(10), events, requests }
  context.session = createPartnerSession({
    intervalSeconds: 5,
    capture: async () => ({
      image: { data: String(context.signature[0]) },
      signature: context.signature
    }),
    answer: async (request) => {
      requests.push(request)
      return reply(request, requests.length)
    },
    emit: (event) => events.push(event)
  })
  t.after(() => context.session.stop())
  context.ofType = (type) => events.filter((event) => event.type === type)
  return context
}

test('ignores the clock, the caret and the app window when comparing screens', () => {
  const before = screenOf(10)
  const clock = [...before]
  clock[3] = 200
  assert.equal(screenChanged(before, clock), false)
  assert.equal(
    screenChanged(
      before,
      before.map((v, i) => (i < 100 ? 200 : v))
    ),
    true
  )
  const covered = before.map((v, i) => (i < 100 ? -1 : v))
  assert.equal(
    screenChanged(
      before.map((v, i) => (i < 100 ? 200 : v)),
      covered
    ),
    false
  )
  assert.equal(screenChanged(null, before), true)
})

test('the "nothing" reply never shows up while streaming', () => {
  const shown = []
  const gate = createDeltaGate((text) => shown.push(text))
  for (const piece of ['NADA', '_NO', 'VO', '\n']) gate(piece)
  assert.deepEqual(shown, [])
  const other = createDeltaGate((text) => shown.push(text))
  for (const piece of ['NA', ' linha 3', ' falta um )']) other(piece)
  assert.equal(shown.join(''), 'NA linha 3 falta um )')
})

test('answers the screen, tells the model its previous answer and can be asked again', async (t) => {
  const context = setup(t, async () => ({ text: '42', provider: 'P' }))
  context.session.start()
  await flush()
  assert.equal(context.ofType('answer')[0].answer, '42')
  context.session.lookNow('e agora?')
  await flush()
  assert.equal(context.requests.length, 2)
  assert.match(context.requests[1].message, /e agora\?/)
})

test('an unchanged screen is not sent again; a changed one is, with the previous answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settle = async () => {
    for (let index = 0; index < 20; index += 1) await Promise.resolve()
  }
  const context = setup(t, async (_request, count) => ({
    text: count === 1 ? '42' : NOTHING_TO_ANSWER,
    provider: 'P'
  }))
  context.session.start()
  await settle()
  t.mock.timers.tick(5_000)
  await settle()
  assert.equal(context.requests.length, 1)
  context.signature = screenOf(90)
  t.mock.timers.tick(5_000)
  await settle()
  assert.equal(context.requests.length, 2)
  assert.match(context.requests[1].message, /42/)
  // "Nothing new" keeps the answer that is already on the window.
  assert.equal(context.ofType('answer').length, 1)
})

test('pausing drops the answer in progress and stops looking', async (t) => {
  let release
  const context = setup(t, () => new Promise((resolve) => (release = resolve)))
  context.session.start()
  await flush()
  context.session.setPaused(true)
  release({ text: 'tarde demais', provider: 'P' })
  await flush()
  assert.equal(context.ofType('answer').length, 0)
  assert.equal(context.events.at(-1).state, 'paused')
  // Asking for one look answers it and stays paused.
  context.session.lookNow()
  release({ text: '42', provider: 'P' })
  await flush()
  release({ text: '42', provider: 'P' })
  await flush()
  assert.equal(context.ofType('answer').length, 1)
  assert.equal(context.events.at(-1).state, 'paused')
})

test('a failure is shown and the same screen is tried again', async (t) => {
  const context = setup(t, async () => {
    throw new Error('sem rede')
  })
  context.session.start()
  await flush()
  assert.deepEqual(context.events.at(-1), { type: 'status', state: 'error', text: 'sem rede' })
})

test('manual mode looks only when asked', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settle = async () => {
    for (let index = 0; index < 20; index += 1) await Promise.resolve()
  }
  const context = setup(t, async () => ({ text: '42', provider: 'P' }))
  context.session.setInterval(0)
  context.session.start()
  await settle()
  t.mock.timers.tick(120_000)
  await settle()
  assert.equal(context.requests.length, 0)
  context.session.lookNow()
  await settle()
  t.mock.timers.tick(120_000)
  await settle()
  assert.equal(context.requests.length, 1)
  // Back to automatic: looks right away.
  context.signature = screenOf(90)
  context.session.setInterval(10)
  await settle()
  assert.equal(context.requests.length, 2)
})

test('a refused key pauses the automatic prints until the user resumes', async (t) => {
  const context = setup(t, async () => {
    throw Object.assign(new Error('chave recusada'), { lasting: true })
  })
  context.session.start()
  await flush()
  assert.equal(context.ofType('paused').length, 1)
  assert.match(context.events.at(-1).text, /Pausado\. chave recusada/)
  context.session.setPaused(false)
  await flush()
  assert.equal(context.requests.length, 2)
})

test('prints put together are sent in order with the current screen, and only once', async (t) => {
  let fails = true
  const context = setup(t, async () => {
    if (fails) throw new Error('sem rede')
    return { text: '42', provider: 'P' }
  })
  const sent = () => context.requests.at(-1).images.map(({ data }) => data)
  context.session.setInterval(0)
  // Quick presses keep their order; nothing is asked yet.
  context.session.collect()
  context.signature = screenOf(12)
  await context.session.collect()
  assert.equal(context.requests.length, 0)
  assert.equal(context.ofType('collected').at(-1).count, 2)
  context.signature = screenOf(90)
  context.session.lookNow('qual é a resposta?')
  await flush()
  assert.deepEqual(sent(), ['12', '12', '90'])
  assert.match(context.requests[0].message, /3 screenshots[\s\S]*qual é a resposta\?/)
  // It failed: they are still there. The screen already kept last is not sent twice.
  fails = false
  context.signature = screenOf(12)
  context.session.lookNow()
  await flush()
  assert.deepEqual(sent(), ['12', '12'])
  assert.equal(context.ofType('collected').at(-1).count, 0)
  context.session.lookNow()
  await flush()
  assert.deepEqual(sent(), ['12'])
})

test('automatic prints wait while others are being put together, which have a limit', async (t) => {
  const context = setup(t, async () => ({ text: '42', provider: 'P' }))
  for (let index = 0; index <= MAX_COLLECTED; index += 1) await context.session.collect()
  assert.equal(context.ofType('collected').at(-1).count, MAX_COLLECTED)
  assert.equal(context.events.at(-1).state, 'error')
  context.session.start()
  await flush()
  assert.equal(context.requests.length, 0)
  context.session.clearCollected()
  assert.equal(context.ofType('collected').at(-1).count, 0)
  context.session.start()
  await flush()
  assert.equal(context.requests.length, 1)
})
