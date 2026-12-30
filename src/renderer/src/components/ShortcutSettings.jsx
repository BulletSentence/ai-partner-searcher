import { useEffect, useState } from 'react'
import { acceleratorFromEvent, shortcutLabel } from '../shortcutKeys'

const FIELDS = [
  { id: 'capture', label: 'Tirar print' },
  { id: 'collect', label: 'Juntar print' },
  { id: 'toggle', label: 'Ocultar ou mostrar a janela' },
  { id: 'focus', label: 'Interagir com a janela ou atravessar' }
]

const NOTES = {
  app: 'Clique no atalho e pressione as teclas novas; Esc cancela. Funcionam com qualquer programa na frente, que deixa de receber essas teclas enquanto o DataWatch estiver aberto.',
  system:
    'Nesta sessão (Wayland) quem guarda os atalhos é o sistema. Para trocar as teclas, abra as configurações dele e procure os atalhos do DataWatch; no GNOME, em Aplicativos › DataWatch.',
  limited:
    'Nesta sessão (Wayland) os atalhos podem não funcionar com outro programa na frente. Nas configurações de teclado do sistema, crie atalhos para os comandos datawatch --capture, --collect, --toggle e --focus.'
}

/** Lets the owner change the global shortcuts by pressing the new keys. */
function ShortcutSettings({ onSaved }) {
  const [shortcuts, setShortcuts] = useState(null)
  // Which shortcut is waiting for its new keys.
  const [recording, setRecording] = useState(null)
  const [message, setMessage] = useState(null)
  const [keeper, setKeeper] = useState('app')

  useEffect(() => {
    window.api.getShortcuts().then(setShortcuts)
    window.api.getShortcutsKeeper().then(setKeeper)
    // Closed in the middle of a change: the shortcuts must work again.
    return () => window.api.suspendShortcuts(false)
  }, [])

  const record = (id) => {
    window.api.suspendShortcuts(true)
    setMessage(null)
    setRecording(id)
  }

  const finish = () => {
    window.api.suspendShortcuts(false)
    setRecording(null)
  }

  const save = async (id, accelerator) => {
    const result = await window.api.setShortcut(id, accelerator)
    setShortcuts(result.shortcuts)
    if (result.error) setMessage({ id, text: result.error })
    else {
      setMessage(null)
      finish()
      onSaved(result.shortcuts)
    }
  }

  const onKeyDown = (event, id) => {
    if (recording !== id || event.key === 'Tab') return
    event.preventDefault()
    // Escape here gives up on the new keys; it must not close the settings too.
    event.nativeEvent.stopImmediatePropagation()
    event.stopPropagation()
    if (event.key === 'Escape') {
      setMessage(null)
      finish()
      return
    }
    const accelerator = acceleratorFromEvent(event)
    if (accelerator) save(id, accelerator)
  }

  if (!shortcuts) return null
  return (
    <div className="shortcut-list">
      {FIELDS.map(({ id, label }) => (
        <div key={id} className="shortcut-row">
          <span id={`shortcut-${id}`}>{label}</span>
          <button
            type="button"
            disabled={keeper === 'system'}
            className={`shortcut-keys${recording === id ? ' is-recording-keys' : ''}`}
            aria-labelledby={`shortcut-${id} shortcut-${id}-keys`}
            onClick={() => recording !== id && record(id)}
            onKeyDown={(event) => onKeyDown(event, id)}
            onBlur={() => recording === id && finish()}
          >
            <span id={`shortcut-${id}-keys`}>
              {recording === id
                ? 'Pressione as teclas…'
                : shortcutLabel(shortcuts[id], window.api.isMac)}
            </span>
          </button>
          {shortcuts[id] && keeper !== 'system' && (
            <button
              type="button"
              className="modal-button"
              aria-label={`Remover o atalho: ${label}`}
              onClick={() => save(id, '')}
            >
              Remover
            </button>
          )}
          {message?.id === id && (
            <p className="shortcut-error" role="alert">
              {message.text}
            </p>
          )}
        </div>
      ))}
      <p className="settings-note">{NOTES[keeper]}</p>
    </div>
  )
}

export default ShortcutSettings
