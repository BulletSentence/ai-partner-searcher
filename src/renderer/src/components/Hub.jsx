import { useEffect, useRef, useState } from 'react'

const DRAG_THRESHOLD = 4

// How much each bar of the recording icon follows the sound.
const BAR_WEIGHTS = [0.45, 0.8, 1, 0.7, 0.4]

/** Bars that move with the meeting's audio, so the icon shows it is really being heard. */
function RecordingIcon({ level }) {
  // Speech stays in the lower part of the scale; the square root makes it visible.
  const strength = Math.sqrt(Math.min(100, Math.max(0, level)) / 100)
  return (
    <span className="hub-bars" aria-hidden="true">
      {BAR_WEIGHTS.map((weight, index) => (
        <span
          key={index}
          style={{ height: `${5 + Math.min(1, strength * 1.4) * weight * 19}px` }}
        />
      ))}
    </span>
  )
}

function recordingLabel({ isStalled, isAnswering, newAnswers }) {
  const parts = [isStalled ? 'Reunião em andamento, sem receber áudio' : 'Gravando a reunião']
  if (isAnswering) parts.push('respondendo')
  if (newAnswers > 0) parts.push(`respostas novas: ${newAnswers}`)
  return `${parts.join(', ')}. Voltar à reunião`
}

/**
 * The home screen: a small floating button. Hovering it (or pressing it) opens the bubbles with
 * the modes; dragging it moves the hub. A new mode is one more entry in `items`.
 * With a meeting collapsed into it, the button shows its state (`recording`) and pressing it
 * calls `onResume`.
 */
function Hub({ items, onResume, recording }) {
  const press = () => (onResume ? onResume() : window.api.pressHub())
  const [state, setState] = useState({ open: false, vertical: 'up', horizontal: 'left' })
  const pressRef = useRef(null)

  useEffect(() => {
    const unsubscribe = window.api.onHubState(setState)
    // Also asks for the current state, sent before this component was listening.
    window.api.setView('hub')
    return unsubscribe
  }, [])

  // Linux does not tell the main process where the pointer is once it leaves the window.
  useEffect(() => {
    if (!window.api.isLinux) return
    const page = document.documentElement
    const enter = () => window.api.setHubHover(true)
    const leave = () => window.api.setHubHover(false)
    page.addEventListener('pointerenter', enter)
    page.addEventListener('pointermove', enter)
    page.addEventListener('pointerleave', leave)
    return () => {
      leave()
      page.removeEventListener('pointerenter', enter)
      page.removeEventListener('pointermove', enter)
      page.removeEventListener('pointerleave', leave)
    }
  }, [])

  const onPointerDown = (event) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pressRef.current = { x: event.screenX, y: event.screenY, dragging: false }
  }

  const onPointerMove = (event) => {
    const started = pressRef.current
    if (!started) return
    if (!started.dragging) {
      const distance = Math.hypot(event.screenX - started.x, event.screenY - started.y)
      if (distance < DRAG_THRESHOLD) return
      started.dragging = true
      window.api.startHubDrag()
    }
    window.api.moveHubDrag()
  }

  const onPointerEnd = (event) => {
    const started = pressRef.current
    pressRef.current = null
    if (started?.dragging) window.api.endHubDrag()
    else if (started && event.type === 'pointerup') press()
  }

  return (
    <div
      className={`app-shell hub hub-${state.vertical} hub-${state.horizontal}${state.open ? ' is-open' : ''}`}
    >
      <nav className="hub-bubbles" aria-label="Modos do DataWatch" inert={!state.open}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`hub-bubble${item.minor ? ' is-minor' : ''}`}
            aria-description={item.description}
            onClick={item.onSelect}
          >
            <span aria-hidden="true" className="hub-bubble-icon">
              {item.icon}
            </span>
            {item.label}
          </button>
        ))}
      </nav>
      <button
        type="button"
        className={`hub-button${recording ? ' is-recording' : ''}${recording?.isStalled ? ' is-stalled' : ''}${recording?.isAnswering ? ' is-answering' : ''}`}
        aria-label={recording ? recordingLabel(recording) : 'Abrir os modos do DataWatch'}
        aria-expanded={state.open}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClick={(event) => {
          // Pointer presses are handled above; this is Enter or Space on the keyboard.
          if (event.detail === 0) press()
        }}
      >
        {recording ? (
          <>
            <RecordingIcon level={recording.isStalled ? 0 : recording.level} />
            {recording.newAnswers > 0 && (
              <span className="hub-badge" aria-hidden="true">
                {Math.min(recording.newAnswers, 9)}
              </span>
            )}
          </>
        ) : (
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <path
              d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="12" r="3.2" fill="currentColor" />
          </svg>
        )}
      </button>
    </div>
  )
}

export default Hub
