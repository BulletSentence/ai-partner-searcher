import { useEffect, useRef, useState } from 'react'

const DRAG_THRESHOLD = 4

/**
 * The home screen: a small floating button. Hovering it (or pressing it) opens the bubbles with
 * the modes; dragging it moves the hub. A new mode is one more entry in `items`.
 */
function Hub({ items }) {
  const [state, setState] = useState({ open: false, vertical: 'up', horizontal: 'left' })
  const pressRef = useRef(null)

  useEffect(() => {
    const unsubscribe = window.api.onHubState(setState)
    // Also asks for the current state, sent before this component was listening.
    window.api.setView('hub')
    return unsubscribe
  }, [])

  const onPointerDown = (event) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pressRef.current = { x: event.screenX, y: event.screenY, dragging: false }
  }

  const onPointerMove = (event) => {
    const press = pressRef.current
    if (!press) return
    if (!press.dragging) {
      const distance = Math.hypot(event.screenX - press.x, event.screenY - press.y)
      if (distance < DRAG_THRESHOLD) return
      press.dragging = true
      window.api.startHubDrag()
    }
    window.api.moveHubDrag()
  }

  const onPointerEnd = (event) => {
    const press = pressRef.current
    pressRef.current = null
    if (press?.dragging) window.api.endHubDrag()
    else if (press && event.type === 'pointerup') window.api.pressHub()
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
        className="hub-button"
        aria-label="Abrir os modos do DataWatch"
        aria-expanded={state.open}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClick={(event) => {
          // Pointer presses are handled above; this is Enter or Space on the keyboard.
          if (event.detail === 0) window.api.pressHub()
        }}
      >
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
      </button>
    </div>
  )
}

export default Hub
