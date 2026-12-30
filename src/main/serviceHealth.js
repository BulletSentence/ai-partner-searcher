import { PROVIDERS, listModels } from './aiProviders.js'

// What stops the app from answering, in words the owner can act on, found before it is needed
// (checkProviders) or when a call fails (classifyProviderError).

const CHECK_TIMEOUT_MS = 5_000
/** Problems that stay until the owner does something; trying again does not help. */
const LASTING = new Set(['auth', 'quota', 'model'])

export function classifyProviderError(error, { provider, model = '' }) {
  const name = PROVIDERS[provider]?.short || provider
  const status = Number(error?.status) || 0
  const message = String(error?.message || '')
  const kindName = `${error?.name} ${error?.constructor?.name}`
  const result = (kind, text) => ({ kind, text, lasting: LASTING.has(kind) })

  if (provider === 'claudeCode') {
    if (error?.code === 'CLAUDE_CODE_MISSING') {
      return result('auth', 'Não encontrei o Claude Code neste computador.')
    }
    if (status === 401 || status === 403 || /not logged in|\/login|oauth token/i.test(message)) {
      return result(
        'auth',
        'O login da assinatura do Claude expirou. No terminal, rode: claude auth login'
      )
    }
    if (/hit your .*limit|usage limit|limit reached/i.test(message)) {
      return result('quota', 'O limite de uso da sua assinatura do Claude acabou por enquanto.')
    }
  }
  // Gemini answers 400, not 401, to a key it does not know.
  if (status === 401 || status === 403 || /api key not valid|api_key_invalid/i.test(message)) {
    return result('auth', `${name} recusou a chave de API. Troque a chave em Configurações.`)
  }
  if (
    status === 402 ||
    /insufficient_quota|credit balance|exceeded your current quota/i.test(
      `${error?.code} ${message}`
    )
  ) {
    return result('quota', `A conta da ${name} está sem créditos ou passou da cota.`)
  }
  if (status === 429) return result('rate', `${name} limitou as consultas. Tente em instantes.`)
  if (status === 404) {
    return result('model', `O modelo ${model} não está disponível em ${name}. Escolha outro.`)
  }
  if (status >= 500) return result('server', `${name} está com problemas (erro ${status}).`)
  if (status) return result('request', `${name} não aceitou a consulta (erro ${status}).`)
  // The caller has already ruled out a cancellation, so an aborted request ran out of time.
  if (/abort|timeout/i.test(`${kindName} ${message}`))
    return result('timeout', `${name} demorou demais.`)
  if (/connection|fetch failed|network|ECONN|ENOTFOUND/i.test(`${kindName} ${message}`)) {
    return result(
      'network',
      provider === 'ollama'
        ? 'O Ollama não está rodando.'
        : `Sem conexão com ${name}. Confira a internet.`
    )
  }
  return result('error', `${name} falhou ao responder.`)
}

export const NO_PROVIDER = {
  kind: 'none',
  text: 'Nenhum provedor de IA configurado. Adicione uma chave, ative a assinatura do Claude ou o Ollama em Configurações.',
  lasting: true
}

/** Asks each configured provider for its models: it costs no tokens and proves the key works. */
export async function checkProviders(plan, { list = listModels } = {}) {
  return Promise.all(
    plan.map(async (target) => {
      const { provider, model, apiKey, url } = target
      try {
        const models = await list(provider, { apiKey, url, timeoutMs: CHECK_TIMEOUT_MS })
        if (models.includes(model)) return { provider, problem: null }
        return { provider, problem: classifyProviderError({ status: 404 }, target) }
      } catch (error) {
        return { provider, problem: classifyProviderError(error, target) }
      }
    })
  )
}

/** Holds the latest known state and tells `onChange` when it becomes different. */
export function createServiceHealth({ onChange }) {
  let providers = []
  let obsidian = null
  let published = ''

  function snapshot() {
    const working = providers.find(({ problem }) => !problem)
    const problems = providers.filter(({ problem }) => problem).map(({ problem }) => problem.text)
    if (!providers.length) problems.push(NO_PROVIDER.text)
    return {
      canAnswer: Boolean(working),
      problems,
      // Which provider answers in place of the ones that do not.
      answeringWith: working && problems.length ? PROVIDERS[working.provider]?.short : '',
      obsidian: obsidian?.text || ''
    }
  }

  function publish() {
    const next = snapshot()
    const serialized = JSON.stringify(next)
    if (serialized === published) return next
    published = serialized
    onChange(next)
    return next
  }

  return {
    snapshot,
    set(nextProviders, nextObsidian) {
      providers = nextProviders
      obsidian = nextObsidian
      return publish()
    },
    /** `problem` is null when the provider has just answered. */
    reportProvider(provider, problem) {
      const entry = providers.find((item) => item.provider === provider)
      // A slow or limited call says nothing lasting about the service.
      if (problem && !problem.lasting && problem.kind !== 'network') return
      if (entry) entry.problem = problem
      else providers = [...providers, { provider, problem }]
      publish()
    },
    setObsidian(problem) {
      obsidian = problem
      publish()
    },
    /** Providers known to refuse go last, so a bad key does not delay every answer. */
    order(plan) {
      const refuses = ({ provider }) =>
        Boolean(providers.find((item) => item.provider === provider)?.problem?.lasting)
      return [...plan.filter((item) => !refuses(item)), ...plan.filter(refuses)]
    }
  }
}
