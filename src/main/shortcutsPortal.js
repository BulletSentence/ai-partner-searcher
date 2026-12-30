import { DEFAULT_SHORTCUTS, isValidShortcut } from './shortcuts.js'

// On Wayland no program can listen to the keyboard of the others. The desktop does it, through its
// portal: it shows the owner the shortcuts once, keeps them, and tells the app when one is pressed.

const PORTAL = 'org.freedesktop.portal.Desktop'
const PORTAL_PATH = '/org/freedesktop/portal/desktop'
const SHORTCUTS = 'org.freedesktop.portal.GlobalShortcuts'
const REGISTRY = 'org.freedesktop.host.portal.Registry'
const ANSWER_TIMEOUT_MS = 8_000

const DESCRIPTIONS = {
  capture: 'Tirar print',
  collect: 'Juntar print',
  toggle: 'Ocultar ou mostrar a janela',
  focus: 'Interagir com a janela ou atravessar'
}
const MODIFIERS = {
  CommandOrControl: 'CTRL',
  Control: 'CTRL',
  Command: 'LOGO',
  Alt: 'ALT',
  Shift: 'SHIFT'
}
const FROM_GTK = { control: 'Control', primary: 'Control', alt: 'Alt', shift: 'Shift' }

/** Electron's "Control+Alt+H" in the format of the portal: "CTRL+ALT+h". */
export function toPortalTrigger(accelerator) {
  const parts = accelerator.split('+')
  const key = parts.pop()
  const name = key === 'Space' ? 'space' : key.length === 1 ? key.toLowerCase() : key
  return [...parts.map((part) => MODIFIERS[part]), name].join('+')
}

/** The keys as the desktop describes them: "Press <Control><Alt>h" on GNOME, "Ctrl+Alt+H" on KDE. */
export function fromTriggerDescription(description = '') {
  const text = description.replace(/^Press\s+/i, '').trim()
  const modifiers = [...text.matchAll(/<(\w+)>/g)].map(
    ([, name]) => FROM_GTK[name.toLowerCase()] || name
  )
  const key = text.replace(/<\w+>/g, '')
  if (!key) return ''
  return [...modifiers, key.length === 1 ? key.toUpperCase() : key].join('+')
}

/**
 * Hands the shortcuts to the desktop. Rejects when it has no such portal or the owner refuses.
 * @param {{name: string, call: Function, onSignal: Function}} bus A connection of its own to the session bus.
 */
export async function bindPortalShortcuts({ bus, appId, saved = {}, actions }) {
  const answers = new Map()
  let current = { capture: '', collect: '', toggle: '', focus: '' }
  let session = ''
  const keep = (list) => {
    const next = { capture: '', collect: '', toggle: '', focus: '' }
    for (const [id, details] of list) {
      if (id in next) next[id] = fromTriggerDescription(details.trigger_description)
    }
    current = next
  }

  await bus.onSignal(({ path, member, body }) => {
    if (member === 'Response') answers.get(path)?.(body)
    else if (body?.[0] !== session) return
    else if (member === 'Activated') actions[body[1]]?.()
    else if (member === 'ShortcutsChanged') keep(body[1])
  })

  // The portal needs to know which app asks, and learns it from the installed .desktop file. Older
  // portals do not have this and find out by themselves.
  await bus.call(REGISTRY, 'Register', 'sa{sv}', [appId, []]).catch(() => {})

  const sender = bus.name.slice(1).replace(/\./g, '_')
  /** `waits` is for the request that stays open while the owner reads the desktop's window. */
  const request = async (member, signature, body, token, waits = false) => {
    const path = `${PORTAL_PATH}/request/${sender}/${token}`
    let timer = null
    const answer = new Promise((resolve, reject) => {
      answers.set(path, resolve)
      if (!waits) {
        timer = setTimeout(() => reject(new Error('o portal não respondeu')), ANSWER_TIMEOUT_MS)
      }
    })
    // Handled below; this keeps a refused call from leaving it unhandled.
    answer.catch(() => {})
    try {
      await bus.call(SHORTCUTS, member, signature, body)
      const [code, results] = await answer
      if (code !== 0)
        throw new Error(code === 1 ? 'recusado na janela do sistema' : 'o portal recusou')
      return results
    } finally {
      clearTimeout(timer)
      answers.delete(path)
    }
  }

  const { session_handle: handle } = await request(
    'CreateSession',
    'a{sv}',
    [
      [
        ['handle_token', ['s', 'datawatch_session']],
        ['session_handle_token', ['s', 'datawatch']]
      ]
    ],
    'datawatch_session'
  )
  session = handle

  const wanted = Object.keys(DESCRIPTIONS)
    .map((id) => {
      const isUsable = saved[id] === '' || isValidShortcut(saved[id])
      return [id, isUsable ? saved[id] : DEFAULT_SHORTCUTS[id]]
    })
    .filter(([, accelerator]) => accelerator)
    .map(([id, accelerator]) => [
      id,
      [
        ['description', ['s', DESCRIPTIONS[id]]],
        ['preferred_trigger', ['s', toPortalTrigger(accelerator)]]
      ]
    ])
  const { shortcuts = [] } = await request(
    'BindShortcuts',
    'oa(sa{sv})sa{sv}',
    [session, wanted, '', [['handle_token', ['s', 'datawatch_bind']]]],
    'datawatch_bind',
    true
  )
  keep(shortcuts)
  return { get: () => ({ ...current }) }
}

/** The session bus, reduced to what the portal needs. */
export async function openSessionBus() {
  const { default: dbus } = await import('dbus-native')
  const bus = dbus.sessionBus()
  await new Promise((resolve, reject) => {
    bus.connection.once('connect', resolve)
    bus.connection.once('error', reject)
  })
  // Logging out closes the bus; by then nobody is listening.
  bus.connection.on('error', (error) => console.warn(`[Portal] ${error.message}`))
  const call = (iface, member, signature, body) =>
    new Promise((resolve, reject) => {
      const message = { destination: PORTAL, path: PORTAL_PATH, interface: iface, member }
      bus.invoke({ ...message, signature, body }, (error, ...values) => {
        if (error) reject(new Error(String(error.message || error)))
        else resolve(values)
      })
    })
  return {
    get name() {
      return bus.name
    },
    call,
    async onSignal(callback) {
      bus.connection.on('message', (message) => {
        if (message.type === 4 && message.path?.startsWith(PORTAL_PATH)) callback(message)
      })
      await new Promise((resolve, reject) => {
        bus.addMatch(`type='signal',sender='${PORTAL}'`, (error) =>
          error ? reject(new Error(String(error.message || error))) : resolve()
        )
      })
    },
    close: () => bus.connection.end()
  }
}
