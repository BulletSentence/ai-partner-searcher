import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

// Answers through the Claude Code installed on this computer, with the owner's own subscription
// instead of an API key. The app only runs the official program: signing in happens in Claude
// Code itself, and its credentials are never read, copied or stored here.

/** Aliases that always point to the latest model of each family, the fastest first. */
export const CLAUDE_CODE_MODELS = ['haiku', 'sonnet', 'opus']

const AUTH_TIMEOUT_MS = 8_000
// These would make Claude Code bill an API key, or believe it runs inside another session.
const DROPPED_ENV = /^(ANTHROPIC_|CLAUDECODE$|CLAUDE_CODE_|ELECTRON_RUN_AS_NODE$)/

function cleanEnv(extra = {}) {
  const kept = Object.entries(process.env).filter(([name]) => !DROPPED_ENV.test(name))
  return { ...Object.fromEntries(kept), ...extra }
}

/** Apps opened from the Dock do not get the terminal's PATH, so the usual places are checked too. */
export function findClaudeCode() {
  if (process.env.DATAWATCH_CLAUDE_PATH) return process.env.DATAWATCH_CLAUDE_PATH
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const folders = [
    join(homedir(), '.local', 'bin'),
    join(homedir(), '.claude', 'local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...(process.env.PATH || '').split(delimiter)
  ]
  return (
    folders
      .filter(Boolean)
      .map((folder) => join(folder, name))
      .find(existsSync) || null
  )
}

/** Runs Claude Code, handing over each line it prints; resolves when it ends or `onLine` returns true. */
function run(args, { input = '', cwd, env, signal, onLine }) {
  const command = findClaudeCode()
  if (!command) {
    const message =
      'Não encontrei o Claude Code neste computador. Instale-o e entre com a sua conta do Claude.'
    return Promise.reject(Object.assign(new Error(message), { code: 'CLAUDE_CODE_MISSING' }))
  }
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const child = spawn(command, args, { cwd, env: cleanEnv(env), signal, windowsHide: true })
    let pending = ''
    let errors = ''
    let isDone = false
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      const lines = (pending + chunk).split('\n')
      pending = lines.pop()
      for (const line of lines) {
        if (isDone || !onLine(line)) continue
        // The answer is complete; waiting for the program to close would only delay it.
        isDone = true
        resolve()
      }
    })
    child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-1_000)))
    child.on('error', (error) => reject(signal?.aborted ? signal.reason : error))
    child.on('close', (code) => {
      if (pending && !isDone) onLine(pending)
      if (code && !isDone)
        reject(new Error(errors.trim() || `Claude Code exited with code ${code}`))
      else resolve()
    })
    // The program may close before reading everything; its own error says why.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

/** The models the subscription can use; throws when Claude Code is missing or signed out. */
export async function listClaudeCodeModels({ timeoutMs = AUTH_TIMEOUT_MS } = {}) {
  let output = ''
  let failure = null
  await run(['auth', 'status'], {
    signal: AbortSignal.timeout(timeoutMs),
    onLine: (line) => {
      output += line
    }
  }).catch((error) => (failure = error))
  let status = null
  try {
    status = JSON.parse(output)
  } catch {
    if (failure) throw failure
  }
  if (!status?.loggedIn || status.authMethod !== 'claude.ai') {
    throw Object.assign(
      new Error(
        'O Claude Code não está com a sua assinatura. No terminal, rode: claude auth login'
      ),
      { status: 401 }
    )
  }
  return CLAUDE_CODE_MODELS
}

/** The program takes one message at a time, so the earlier turns go as text before the question. */
function singleMessage(history) {
  const last = history.at(-1)
  const earlier = history
    .slice(0, -1)
    .map(({ role, content }) => `${role === 'user' ? 'Pergunta' : 'Resposta dada'}: ${content}`)
  const text = earlier.length
    ? `Perguntas e respostas anteriores (só para contexto):\n${earlier.join('\n\n')}\n\n---\n\nResponda agora:\n${last.content}`
    : last.content
  const image = last.image && {
    type: 'image',
    source: { type: 'base64', media_type: last.image.mimeType, data: last.image.data }
  }
  return {
    type: 'user',
    message: { role: 'user', content: [...(image ? [image] : []), { type: 'text', text }] }
  }
}

/** Same contract as the other providers: streams through `onDelta` and returns the whole text. */
export async function streamClaudeCode({ model }, system, history, onDelta, signal, options = {}) {
  // An empty folder: nothing of the owner's files or settings takes part in the answer.
  const folder = await mkdtemp(join(tmpdir(), 'datawatch-claude-'))
  try {
    const systemPath = join(folder, 'system.txt')
    await writeFile(systemPath, system, { mode: 0o600 })
    let text = ''
    let result = null
    await run(
      [
        '--print',
        '--safe-mode',
        ...['--tools', ''],
        '--strict-mcp-config',
        '--no-session-persistence',
        ...['--model', model],
        ...['--system-prompt-file', systemPath],
        ...['--input-format', 'stream-json'],
        ...['--output-format', 'stream-json'],
        '--include-partial-messages',
        '--verbose'
      ],
      {
        cwd: folder,
        // A live answer cannot wait for the model to think first.
        env: options.thinks ? {} : { MAX_THINKING_TOKENS: '0' },
        input: `${JSON.stringify(singleMessage(history))}\n`,
        signal,
        onLine: (line) => {
          let event
          try {
            event = JSON.parse(line)
          } catch {
            return false
          }
          const delta = event.type === 'stream_event' && event.event?.delta
          if (delta?.type === 'text_delta') {
            text += delta.text
            onDelta?.(delta.text)
          }
          if (event.type === 'result') result = event
          return Boolean(result)
        }
      }
    )
    if (!result || result.is_error) {
      throw Object.assign(new Error(String(result?.result || 'Claude Code gave no answer.')), {
        status: result?.api_error_status || undefined
      })
    }
    return text || result.result || ''
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
