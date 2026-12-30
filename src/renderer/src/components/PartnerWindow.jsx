import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { contextSummary } from '../contextSources'
import HealthNotice from './HealthNotice'
import PartnerContext from './PartnerContext'
import ShortcutSettings from './ShortcutSettings'

// 0 is manual: no automatic prints (see partnerSession.js in the main process).
const MANUAL = 0
const INTERVALS = [5, 10, 15, 30, 60]
const PREVIOUS_ANSWERS = 3

function CopyButton({ getText }) {
  const [label, setLabel] = useState('Copiar')
  const copy = async () => {
    try {
      await window.api.copyText(getText())
      setLabel('Copiado')
    } catch {
      setLabel('Não copiou')
    }
    setTimeout(() => setLabel('Copiar'), 1_500)
  }
  return (
    <button type="button" className="partner-copy" onClick={copy}>
      {label}
    </button>
  )
}

function CodeBlock({ children }) {
  const ref = useRef(null)
  return (
    <div className="partner-code">
      <CopyButton getText={() => ref.current?.innerText || ''} />
      <pre ref={ref}>{children}</pre>
    </div>
  )
}

const markdownComponents = { pre: CodeBlock }

function Answer({ children }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
      {children}
    </ReactMarkdown>
  )
}

/** Partner mode: watches the screen and shows what it solved, newest first. */
function PartnerWindow({
  interval,
  language,
  context,
  onContextChange,
  onShortcutsSaved,
  providerLabel,
  onIntervalChange,
  health,
  isCheckingHealth,
  onCheckHealth,
  onSettings,
  onHome
}) {
  const [status, setStatus] = useState({ state: 'looking', text: 'Olhando a tela…' })
  const [answers, setAnswers] = useState([])
  // The answer being written; null when there is none.
  const [draft, setDraft] = useState(null)
  const [isPaused, setIsPaused] = useState(false)
  const [question, setQuestion] = useState('')
  // Which panel takes the place of the answers: 'context', 'shortcuts' or none.
  const [panel, setPanel] = useState(null)
  const isContextOpen = panel === 'context'
  const togglePanel = (name) => setPanel((current) => (current === name ? null : name))
  // Whether each source is being prepared, ready or failing, as the main process reports it.
  const [sourceStates, setSourceStates] = useState({})
  const optionsRef = useRef({ intervalSeconds: interval, language, context })

  useEffect(() => {
    const unsubscribe = window.api.onPartnerEvent((event) => {
      if (event.type === 'status') setStatus({ state: event.state, text: event.text })
      else if (event.type === 'context') {
        setSourceStates((states) => ({ ...states, [event.source]: event }))
      } else if (event.type === 'start') setDraft({ question: event.question, text: '' })
      else if (event.type === 'delta') {
        setDraft((current) => current && { ...current, text: current.text + event.delta })
      } else if (event.type === 'paused') setIsPaused(true)
      else if (event.type === 'nothing') setDraft(null)
      else if (event.type === 'answer') {
        setDraft(null)
        setAnswers((current) => [event, ...current].slice(0, PREVIOUS_ANSWERS + 1))
      }
    })
    window.api.startPartner(optionsRef.current)
    return () => {
      unsubscribe()
      window.api.stopPartner()
    }
  }, [])

  const { useProjects, projectPaths, useObsidian, vaultPath } = context
  useEffect(() => {
    window.api.setPartnerContext({ useProjects, projectPaths, useObsidian, vaultPath })
  }, [useProjects, projectPaths, useObsidian, vaultPath])

  const togglePause = () => {
    window.api.setPartnerPaused(!isPaused)
    setIsPaused(!isPaused)
  }

  const ask = (event) => {
    event.preventDefault()
    const text = question.trim()
    if (!text) return
    window.api.lookWithPartner(text)
    setQuestion('')
  }

  const failingSources = [
    useProjects && projectPaths && sourceStates.projects,
    useObsidian && vaultPath && sourceStates.obsidian
  ].filter((source) => source?.state === 'error')

  const isBusy = status.state === 'looking' || status.state === 'thinking'
  // While a new answer is being written it takes the place of the current one.
  const current = draft?.text
    ? { question: draft.question, answer: draft.text }
    : answers[0] || null
  const previous = draft?.text ? answers.slice(0, PREVIOUS_ANSWERS) : answers.slice(1)

  return (
    <div className="app-shell partner-shell">
      <div className="partner-topbar">
        <span className="bar-title drag-handle" title="Arraste para mover a janela">
          Modo parceiro
        </span>
        <button
          type="button"
          className="topbar-text-button"
          aria-expanded={panel === 'shortcuts'}
          title="Teclas para tirar print e para ocultar ou mostrar a janela"
          onClick={() => togglePanel('shortcuts')}
        >
          Atalhos
        </button>
        <button type="button" className="topbar-text-button" onClick={onHome}>
          Início
        </button>
        <button
          type="button"
          className="partner-icon-button"
          aria-label="Minimizar janela"
          onClick={() => window.api.minimize()}
        >
          ─
        </button>
        <button
          type="button"
          className="partner-icon-button is-close"
          aria-label="Fechar o DataWatch"
          onClick={() => window.api.close()}
        >
          ✕
        </button>
      </div>

      <div className="hud-options partner-options">
        {interval !== MANUAL && (
          <button type="button" onClick={togglePause} aria-pressed={isPaused}>
            {isPaused ? 'Retomar' : 'Pausar'}
          </button>
        )}
        <button
          type="button"
          onClick={() => window.api.lookWithPartner()}
          title="Tirar um print e responder agora; as teclas estão em Atalhos"
        >
          Tirar print
        </button>
        <label title="De quanto em quanto tempo o parceiro tira um print, ou só quando você pedir">
          <span className="opt-label">Prints</span>
          <select
            className="answer-count-select"
            value={interval}
            onChange={(event) => {
              const seconds = Number(event.target.value)
              onIntervalChange(seconds)
              if (seconds === MANUAL) setIsPaused(false)
              window.api.setPartnerInterval(seconds)
            }}
          >
            <option value={MANUAL}>Manual</option>
            {INTERVALS.map((seconds) => (
              <option key={seconds} value={seconds}>
                A cada {seconds} s
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => togglePanel('context')}
          aria-expanded={isContextOpen}
          title="Pastas de projeto e Obsidian em que o parceiro pode buscar"
        >
          Contexto: {contextSummary(context)}
        </button>
      </div>

      <div
        className={`partner-status is-${status.state}${isBusy ? ' is-busy' : ''}`}
        role="status"
        title={status.text}
      >
        <span>{status.text}</span>
      </div>

      <HealthNotice
        // With no provider at all, the empty window below already says so.
        health={providerLabel ? health : null}
        isChecking={isCheckingHealth}
        onRetry={onCheckHealth}
        onSettings={onSettings}
      />
      {!isContextOpen && failingSources.length > 0 && (
        <div className="health-notice" role="alert">
          <div className="health-notice-text">
            {failingSources.map(({ source, text }) => (
              <p key={source}>{text}</p>
            ))}
          </div>
        </div>
      )}

      {isContextOpen && (
        <PartnerContext
          context={context}
          states={sourceStates}
          onChange={onContextChange}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'shortcuts' && (
        <section className="partner-context" aria-label="Atalhos">
          <div className="partner-context-header">
            <h3>Atalhos</h3>
            <button type="button" className="modal-button" onClick={() => setPanel(null)}>
              Fechar
            </button>
          </div>
          <ShortcutSettings onSaved={onShortcutsSaved} />
        </section>
      )}

      <div className="partner-answers markdown-content" hidden={panel !== null}>
        {current ? (
          <>
            {current.question && <div className="answer-question">{current.question}</div>}
            <Answer>{current.answer}</Answer>
            {current.sources?.length > 0 && (
              <div className="previous-answer-sources" title={current.sources.join('\n')}>
                Arquivos consultados:{' '}
                {current.sources.map((path) => path.split(/[\\/]/).pop()).join(' · ')}
              </div>
            )}
          </>
        ) : (
          <div className="partner-empty">
            {providerLabel ? (
              <>
                {interval === MANUAL
                  ? 'Deixe na tela um código, um erro ou uma pergunta e clique em Tirar print.'
                  : 'Deixe na tela um código, um erro ou uma pergunta. A resposta aparece aqui.'}
                <small>Os prints vão para {providerLabel} e não são salvos no computador.</small>
              </>
            ) : (
              <>
                Falta um provedor de IA que aceite imagens.
                <button type="button" className="modal-button" onClick={onSettings}>
                  Abrir configurações
                </button>
              </>
            )}
          </div>
        )}
        {previous.map((item) => (
          <div key={item.at} className="previous-answer">
            <div className="previous-answer-label">
              {new Date(item.at).toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit'
              })}
            </div>
            {item.question && <div className="answer-question">{item.question}</div>}
            <Answer>{item.answer}</Answer>
          </div>
        ))}
      </div>

      <form className="partner-ask" onSubmit={ask}>
        <input
          aria-label="Pergunta sobre a tela"
          data-question-field
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Pergunte sobre o que está na tela…"
        />
        <button
          type="submit"
          className="modal-button modal-button-primary"
          disabled={!question.trim()}
        >
          Enviar
        </button>
      </form>
    </div>
  )
}

export default PartnerWindow
