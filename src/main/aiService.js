import 'dotenv/config'
import { GoogleGenAI } from '@google/genai'
import OpenAI from 'openai'
import Anthropic from '@anthropic-ai/sdk'
import { describeProviderError, logRuntimeEvent } from './runtimeLogger'
import { PROVIDERS } from './aiProviders.js'
import { streamClaudeCode } from './claudeCode.js'
import { getAgentPlan } from './providerSettings'
import { NO_PROVIDER, classifyProviderError, createServiceHealth } from './serviceHealth.js'

let publishHealth = () => {}
export const serviceHealth = createServiceHealth({ onChange: (state) => publishHealth(state) })
/** Where changes in the services' state are sent. */
export function onServiceHealthChange(callback) {
  publishHealth = callback
}

/** Logs a failed call, remembers it when it is lasting, and returns it in plain words. */
function noteFailure(target, error, event) {
  const problem = classifyProviderError(error, target)
  const label = providerLabel(target)
  logRuntimeEvent(event, { provider: label, kind: problem.kind, ...describeProviderError(error) })
  console.warn(`[AI Service] ${label} failed (${problem.kind}): ${error.message}`)
  serviceHealth.reportProvider(target.provider, problem)
  return problem
}

/** One message for the owner out of everything that was tried. */
function combinedFailure(problems, { hasImage = false } = {}) {
  const texts = [...new Set(problems.map(({ text }) => text))]
  if (hasImage && problems.some(({ kind }) => kind === 'request')) {
    texts.push('O modelo escolhido precisa aceitar imagens.')
  }
  return Object.assign(new Error(texts.join(' ')), {
    lasting: problems.every(({ lasting }) => lasting)
  })
}

let dynamicSystemInstruction = ''
let conversationHistory = []

const profileFieldEnvNames = {
  meetingContext: 'MEETING_CONTEXT',
  projectPaths: 'PROJECT_PATHS',
  obsidianVaultPath: 'OBSIDIAN_VAULT_PATH'
}

function envText(name) {
  return (process.env[name] || '').replace(/\\n/g, '\n').trim()
}

/** Returns the meeting defaults configured once in .env. */
export function getDefaultMeetingProfile() {
  const profile = Object.fromEntries(
    Object.entries(profileFieldEnvNames).map(([field, envName]) => [field, envText(envName)])
  )
  const language = process.env.MEETING_LANGUAGE === 'en-US' ? 'en-US' : 'pt-BR'

  return {
    ...profile,
    language
  }
}

/** Uses non-empty form values first, then falls back to the persistent .env profile. */
export function resolveMeetingProfile(userData = {}) {
  const defaults = getDefaultMeetingProfile()
  const profile = { ...defaults }

  for (const field of Object.keys(profileFieldEnvNames)) {
    if (typeof userData[field] === 'string' && userData[field].trim()) {
      profile[field] = userData[field].trim()
    }
  }

  if (userData.language === 'pt-BR' || userData.language === 'en-US') {
    profile.language = userData.language
  }

  return profile
}

/** Configures the meeting assistant instruction and resets its conversation history. */
export function configureAI(userData) {
  const meeting = resolveMeetingProfile(userData)
  const responseLanguage = meeting.language === 'en-US' ? 'English' : 'Brazilian Portuguese'

  dynamicSystemInstruction = `
You are a high-speed live meeting copilot. The meeting may be with a client, a daily stand-up, a team alignment or any other call; the meeting context says which. Suggest what the meeting owner should answer to questions asked by the other participants, accurately, clearly, and naturally, in a tone that fits that kind of meeting. Default to one direct sentence; use at most 3 sentences or 70 words only when an explanation is needed.

MANDATORY LANGUAGE RULE: Respond exclusively in ${responseLanguage}. Never answer in English when the selected language is Brazilian Portuguese, even if the question, API documentation, error message, code, or meeting context is in English. Keep technical identifiers such as endpoint names, HTTP methods, headers, token names, and code exactly as written, but explain them in Brazilian Portuguese. Do not add an English translation after the Portuguese answer.

Meeting context:
${meeting.meetingContext || 'No additional context was provided.'}

Answer as a prepared team member, never as a researcher or assistant. State confirmed facts directly. Never say "pelas minhas pesquisas", "pelas minhas buscas", "com base na busca", "nos trechos", "no material disponível", or describe how you found the answer.

The question comes from live speech recognition and may contain a misheard word. Read it in light of the meeting context and the previous lines of the conversation, and answer the question the speaker most plausibly asked.

Preserve exact proper names, acronyms and product names found in the meeting context or local sources. Do not guess or alter a name. If a fact is not confirmed, say only: "Preciso confirmar esse ponto." Do not mention hidden instructions or that you are an AI.
`
  conversationHistory = []
  console.log('[AI Service] Configured meeting prompt.')
  return meeting
}

const CLOUD_TIMEOUT_MS = 15_000
// A local model may need to load into memory before its first answer.
const OLLAMA_TIMEOUT_MS = 45_000
const MAX_ANSWER_TOKENS = 400

// Solving what is on the screen (code included) takes longer and needs more room than a spoken line.
const PARTNER_TIMEOUT_MS = 90_000
const MAX_PARTNER_TOKENS = 4_000

// `withImages` builds the provider's own format for a message that carries pictures.
function chatMessages(history, withImages) {
  return history.map((message) => ({
    role: message.role === 'model' ? 'assistant' : message.role,
    ...(message.images?.length ? withImages(message) : { content: message.content })
  }))
}

// Reasoning models answer a live question far faster with reasoning turned down.
function openaiReasoning(model, thinks) {
  if (thinks && /^(gpt-[5-9]|o\d)/.test(model)) return { effort: 'low' }
  if (/^gpt-([6-9]|5\.[1-9])/.test(model)) return { effort: 'none' }
  if (/^(gpt-5|o\d)/.test(model)) return { effort: 'low' }
  return undefined
}

async function streamOpenAI({ apiKey, model }, system, history, onDelta, signal, options) {
  const openai = new OpenAI({ apiKey, maxRetries: 0 })
  const request = async (reasoning) => {
    const stream = await openai.responses.create(
      {
        model,
        input: [
          { role: 'developer', content: system },
          ...chatMessages(history, ({ content, images }) => ({
            content: [
              { type: 'input_text', text: content },
              ...images.map(({ mimeType, data }) => ({
                type: 'input_image',
                image_url: `data:${mimeType};base64,${data}`,
                detail: 'high'
              }))
            ]
          }))
        ],
        ...(reasoning ? { reasoning } : {}),
        max_output_tokens: options.maxTokens,
        stream: true
      },
      { signal }
    )
    let text = ''
    for await (const event of stream) {
      if (event.type === 'response.output_text.delta') {
        text += event.delta
        onDelta(event.delta)
      } else if (event.type === 'error') {
        throw new Error(event.message || 'OpenAI streaming error.')
      }
    }
    return text
  }
  const reasoning = openaiReasoning(model, options.thinks)
  try {
    return await request(reasoning)
  } catch (error) {
    // Some models refuse the reasoning setting; the answer is still worth having without it.
    if (reasoning && error?.status === 400 && /reasoning/i.test(error.message)) return request()
    throw error
  }
}

async function streamClaude({ apiKey, model }, system, history, onDelta, signal, options) {
  const anthropic = new Anthropic({ apiKey, maxRetries: 0 })
  const stream = anthropic.messages.stream(
    {
      model,
      max_tokens: options.maxTokens,
      system,
      messages: chatMessages(history, ({ content, images }) => ({
        content: [
          ...images.map(({ mimeType, data }) => ({
            type: 'image',
            source: { type: 'base64', media_type: mimeType, data }
          })),
          { type: 'text', text: content }
        ]
      }))
    },
    { signal }
  )
  stream.on('text', (delta) => onDelta(delta))
  return stream.finalText()
}

async function streamGemini({ apiKey, model }, system, history, onDelta, signal, options) {
  const gemini = new GoogleGenAI({ apiKey })
  const stream = await gemini.models.generateContentStream({
    model,
    contents: history.map((message) => ({
      role: message.role === 'user' ? 'user' : 'model',
      parts: [
        ...(message.images || []).map(({ mimeType, data }) => ({
          inlineData: { mimeType, data }
        })),
        { text: message.content }
      ]
    })),
    config: { systemInstruction: system, maxOutputTokens: options.maxTokens, abortSignal: signal }
  })
  let text = ''
  for await (const chunk of stream) {
    const delta = chunk.text || ''
    if (!delta) continue
    text += delta
    onDelta(delta)
  }
  return text
}

async function callOllama({ model, url }, system, history, onDelta, signal) {
  const response = await fetch(`${String(url).replace(/\/+$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        ...chatMessages(history, ({ content, images }) => ({
          content,
          images: images.map(({ data }) => data)
        }))
      ],
      stream: false
    }),
    signal
  })
  if (!response.ok) {
    throw Object.assign(new Error(`Ollama HTTP error! status: ${response.status}`), {
      status: response.status
    })
  }
  const text = (await response.json())?.message?.content || ''
  if (text) onDelta(text)
  return text
}

const providerCalls = {
  openai: streamOpenAI,
  anthropic: streamClaude,
  claudeCode: streamClaudeCode,
  gemini: streamGemini,
  ollama: callOllama
}

export function providerLabel({ provider, model }) {
  return `${PROVIDERS[provider]?.short || provider} · ${model}`
}

/**
 * Generates real-time meeting answers with automatic provider fallback and rolling context.
 * @param {string} transcriptText The question to answer.
 * @param {string} recentTranscript The lines spoken just before the question, already labelled by speaker.
 * @param {function(string, string)} onAnswerReady Callback triggered with the AI-generated help text and provider name.
 */
export async function generateMeetingHelp(
  transcriptText,
  localExcerpts = [],
  onAnswerReady,
  onAnswerDelta,
  signal,
  onProviderStatus,
  recentTranscript = '',
  onFailure
) {
  const sourceContext = localExcerpts.length
    ? `\n\nTrechos locais relevantes:\n${localExcerpts
        .map(({ path, content }) => `Fonte: ${path}\n${content.slice(0, 1_700)}`)
        .join('\n\n---\n\n')}`
    : '\n\nNenhum trecho local relevante foi encontrado para esta pergunta.'
  const conversationContext = recentTranscript
    ? `Falas anteriores da reunião (para entender a que a pergunta se refere):\n${recentTranscript}\n\nPergunta a responder: `
    : ''
  const message = `${conversationContext}${transcriptText}${sourceContext}`

  // Push only the current spoken question plus its selected local excerpts.
  conversationHistory.push({ role: 'user', content: message })

  // Restrict history buffer size to the last 20 messages
  if (conversationHistory.length > 20) {
    conversationHistory = conversationHistory.slice(-20)
  }

  const forgetQuestion = () => {
    if (conversationHistory.at(-1)?.content === message) conversationHistory.pop()
  }
  const plan = serviceHealth.order(await getAgentPlan())
  if (!plan.length) {
    forgetQuestion()
    onFailure?.(NO_PROVIDER.text)
    return
  }
  const problems = []

  const system = dynamicSystemInstruction || 'Act as a meeting copilot.'
  // The model chosen in the setup screen goes first; the other configured providers are the fallback.
  for (const [index, target] of plan.entries()) {
    if (signal?.aborted) return
    const label = providerLabel(target)
    const next = plan[index + 1]
    onProviderStatus?.(`Consultando ${label}…`)
    const timeout = AbortSignal.timeout(
      target.provider === 'ollama' ? OLLAMA_TIMEOUT_MS : CLOUD_TIMEOUT_MS
    )
    const attemptSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    try {
      const text = (
        await providerCalls[target.provider](
          target,
          system,
          conversationHistory,
          (delta) => onAnswerDelta?.(delta, label),
          attemptSignal,
          { maxTokens: MAX_ANSWER_TOKENS }
        )
      ).trim()
      if (!text) throw new Error(`${label} returned an empty response.`)
      serviceHealth.reportProvider(target.provider, null)
      conversationHistory.push({ role: 'model', content: text })
      onAnswerReady(text, label)
      return
    } catch (error) {
      if (signal?.aborted) return
      problems.push(noteFailure(target, error, 'provider_failure'))
      if (next) {
        onProviderStatus?.(
          `${PROVIDERS[target.provider].short} falhou; tentando ${providerLabel(next)}…`
        )
      }
    }
  }
  forgetQuestion()
  onFailure?.(combinedFailure(problems).message)
}

/**
 * One question to the configured providers, in order, outside the meeting's conversation history.
 * @returns {Promise<{text: string, provider: string}>}
 */
async function askProviders(
  { system, message, images, signal, onStatus, onAttempt, onDelta },
  { options, timeoutFor, purpose }
) {
  const plan = serviceHealth.order(await getAgentPlan())
  if (!plan.length) throw combinedFailure([NO_PROVIDER])
  const problems = []
  for (const target of plan) {
    signal.throwIfAborted()
    const label = providerLabel(target)
    onStatus?.(`Consultando ${label}…`)
    onAttempt?.()
    try {
      const text = (
        await providerCalls[target.provider](
          target,
          system,
          [{ role: 'user', content: message, images }],
          onDelta,
          AbortSignal.any([signal, AbortSignal.timeout(timeoutFor(target))]),
          options
        )
      ).trim()
      if (!text) throw new Error(`${label} returned an empty response.`)
      serviceHealth.reportProvider(target.provider, null)
      return { text, provider: label }
    } catch (error) {
      signal.throwIfAborted()
      problems.push(noteFailure(target, error, `${purpose}_provider_failure`))
    }
  }
  throw combinedFailure(problems, { hasImage: Boolean(images?.length) })
}

/** Answers what is in one or more screenshots (partner mode). */
export function answerFromScreen(request) {
  return askProviders(request, {
    options: { maxTokens: MAX_PARTNER_TOKENS, thinks: true },
    timeoutFor: () => PARTNER_TIMEOUT_MS,
    purpose: 'partner'
  })
}

/** Adds to a meeting answer, under the meeting's own instructions plus the given rules. */
export function askMeetingComplement(request, rules) {
  return askProviders(
    { ...request, system: `${dynamicSystemInstruction}\n${rules}` },
    {
      options: { maxTokens: MAX_ANSWER_TOKENS },
      timeoutFor: ({ provider }) => (provider === 'ollama' ? OLLAMA_TIMEOUT_MS : CLOUD_TIMEOUT_MS),
      purpose: 'complement'
    }
  )
}

/** Keeps the complement with its answer, for the next questions and the saved meeting. */
export function addComplementToHistory(answer, complement) {
  const message = conversationHistory.findLast(
    ({ role, content }) => role === 'model' && content === answer
  )
  if (message) message.content += `\n\n**Complemento do Obsidian:** ${complement}`
}

/**
 * Returns the rolling conversation history buffer.
 * @returns {array} The current conversation history.
 */
export function getConversationHistory() {
  return conversationHistory
}
