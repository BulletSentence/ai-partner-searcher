// The global shortcuts the owner can change. They work while another app has the focus, so each
// one takes its keys away from every other program while DataWatch is open.

export const DEFAULT_SHORTCUTS = {
  capture: 'CommandOrControl+Shift+S',
  collect: 'Control+Alt+J',
  toggle: 'Control+Alt+H',
  focus: 'Insert'
}

const MODIFIERS = ['CommandOrControl', 'Command', 'Control', 'Alt', 'Shift']
// Keys that type nothing, so they can be used alone.
const LONE_KEY = /^(F([1-9]|1\d|2[0-4])|Insert)$/
const KEY = /^([A-Z0-9]|Space|Up|Down|Left|Right)$/

/** Two modifiers and a key, or a key that types nothing: anything less would break typing or copy and paste. */
export function isValidShortcut(accelerator) {
  if (typeof accelerator !== 'string') return false
  const parts = accelerator.split('+')
  const key = parts.pop()
  if (new Set(parts).size !== parts.length) return false
  if (!parts.every((part) => MODIFIERS.includes(part))) return false
  return LONE_KEY.test(key) || (KEY.test(key) && parts.length >= 2)
}

const normalize = (accelerator, isMac) =>
  accelerator
    .replace('CommandOrControl', isMac ? 'Command' : 'Control')
    .split('+')
    .sort()
    .join('+')

/**
 * @param {{register: Function, unregister: Function}} registry Electron's globalShortcut.
 * @param {{capture: Function, collect: Function, toggle: Function, focus: Function}} actions What each shortcut does.
 */
export function createShortcuts({ registry, actions, isMac = false }) {
  // An empty string is a shortcut the owner turned off.
  const current = { capture: '', collect: '', toggle: '', focus: '' }
  let isSuspended = false

  function register(id, accelerator) {
    try {
      return registry.register(accelerator, actions[id])
    } catch {
      return false
    }
  }

  function set(id, accelerator) {
    if (!(id in current)) return 'Atalho desconhecido.'
    if (accelerator && !isValidShortcut(accelerator)) {
      return 'Use pelo menos duas teclas modificadoras com uma letra ou número, uma tecla F ou Insert.'
    }
    const isTaken = Object.entries(current).some(
      ([other, value]) =>
        other !== id && value && normalize(value, isMac) === normalize(accelerator, isMac)
    )
    if (accelerator && isTaken) return 'Esse atalho já está em uso no DataWatch.'
    const previous = current[id]
    if (previous && !isSuspended) registry.unregister(previous)
    if (accelerator && !register(id, accelerator)) {
      if (previous && !isSuspended) register(id, previous)
      return 'O sistema ou outro programa já usa esse atalho. Escolha outro.'
    }
    // While suspended it was only being tried; resume() registers it with the others.
    if (accelerator && isSuspended) registry.unregister(accelerator)
    current[id] = accelerator
    return ''
  }

  return {
    get: () => ({ ...current }),
    /** Returns the reason when the shortcut cannot be used; the previous one is then kept. */
    set,
    /** Applies the saved choices at startup; a missing or damaged one falls to the default. */
    load(saved = {}) {
      for (const id of Object.keys(current)) {
        const isUsable = saved[id] === '' || isValidShortcut(saved[id])
        set(id, isUsable ? saved[id] : DEFAULT_SHORTCUTS[id])
      }
    },
    /** While a new shortcut is being typed, the current ones must not fire. */
    suspend(suspended) {
      if (suspended === isSuspended) return
      isSuspended = suspended
      for (const [id, accelerator] of Object.entries(current)) {
        if (!accelerator) continue
        if (suspended) registry.unregister(accelerator)
        else register(id, accelerator)
      }
    }
  }
}
