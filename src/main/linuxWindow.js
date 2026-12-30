import x11 from 'x11'

// On Linux, Electron can only choose at creation whether a window takes the keyboard, and one that
// does not is left out of the window manager: it can never be typed in. So the window is a normal
// one, and what the window manager and the X server know about it is changed here directly.

const INPUT_HINT = 1
const FROM_USER = 2
const STATE_ADD = 1
const SUBSTRUCTURE_EVENTS = 0x180000
const CLIENT_MESSAGE = 33
const MAX_SIDE = 32_767
const PROPERTY_CHANGES = 0x400000

const promised = (call) =>
  new Promise((resolve, reject) => {
    call((error, value) => (error ? reject(error) : resolve(value)))
  })

/** The WM_HINTS property with the window's wish for the keyboard, keeping the rest of it. */
export function withInputHint(hints, accepts) {
  const next = Buffer.alloc(36)
  hints?.copy(next, 0, 0, Math.min(hints.length, next.length))
  next.writeUInt32LE((next.readUInt32LE(0) | INPUT_HINT) >>> 0, 0)
  next.writeUInt32LE(accepts ? 1 : 0, 4)
  return next
}

/** The WM_PROTOCOLS property with or without WM_TAKE_FOCUS. */
export function withTakeFocus(protocols, takeFocus, accepts) {
  const atoms = []
  for (let at = 0; at + 4 <= (protocols?.length || 0); at += 4) {
    const atom = protocols.readUInt32LE(at)
    if (atom !== takeFocus) atoms.push(atom)
  }
  if (accepts) atoms.push(takeFocus)
  const next = Buffer.alloc(atoms.length * 4)
  atoms.forEach((atom, index) => next.writeUInt32LE(atom, index * 4))
  return next
}

async function connect(windowId, onActiveChange) {
  const display = await promised((done) => x11.createClient(done))
  const X = display.client
  // The window may close between a request and its answer; that must not end the app.
  X.on('error', (error) => console.warn(`[X11] ${error.message}`))
  const shape = await promised((done) => X.require('shape', done))
  const atom = (name) => promised((done) => X.InternAtom(false, name, done))
  const names = ['WM_HINTS', 'WM_PROTOCOLS', 'WM_TAKE_FOCUS', 'ATOM', '_NET_ACTIVE_WINDOW']
  const [hints, protocols, takeFocus, atomType, activeWindow] = await Promise.all(names.map(atom))
  const [windowType, utility, state, skipTaskbar, skipPager] = await Promise.all(
    [
      '_NET_WM_WINDOW_TYPE',
      '_NET_WM_WINDOW_TYPE_UTILITY',
      '_NET_WM_STATE',
      '_NET_WM_STATE_SKIP_TASKBAR',
      '_NET_WM_STATE_SKIP_PAGER'
    ].map(atom)
  )
  const property = async (name) =>
    (await promised((done) => X.GetProperty(0, windowId, name, 0, 0, 1_024, done))).data
  /** Everything sent so far has been handled by the server. */
  const settled = () => promised((done) => X.GetInputFocus(done))

  const { root } = display.screen[0]
  let isActive = false
  const readActive = async () => {
    const { data } = await promised((done) => X.GetProperty(0, root, activeWindow, 0, 0, 1, done))
    const next = data?.length >= 4 && data.readUInt32LE(0) === windowId
    if (next === isActive) return
    isActive = next
    onActiveChange(isActive)
  }
  X.ChangeWindowAttributes(root, { eventMask: PROPERTY_CHANGES })
  X.on('event', (event) => {
    if (event.name === 'PropertyNotify' && event.atom === activeWindow) readActive().catch(() => {})
  })

  /** Asks the window manager for something, the way task bars do. */
  const ask = async (request, ...values) => {
    const message = Buffer.alloc(32)
    message.writeUInt8(CLIENT_MESSAGE, 0)
    message.writeUInt8(32, 1)
    message.writeUInt32LE(windowId, 4)
    message.writeUInt32LE(request, 8)
    values.forEach((value, index) => message.writeUInt32LE(value, 12 + index * 4))
    X.SendEvent(root, false, SUBSTRUCTURE_EVENTS, message)
    await settled()
  }

  return {
    async setAcceptsFocus(accepts) {
      const [currentHints, currentProtocols] = [await property(hints), await property(protocols)]
      X.ChangeProperty(0, windowId, hints, hints, 32, withInputHint(currentHints, accepts))
      const list = withTakeFocus(currentProtocols, takeFocus, accepts)
      X.ChangeProperty(0, windowId, protocols, atomType, 32, list)
      await settled()
    },
    activate: () => ask(activeWindow, FROM_USER),
    /** Before it is first shown: otherwise GNOME announces each return as "DataWatch is ready". */
    async setAsUtility() {
      const type = Buffer.alloc(4)
      type.writeUInt32LE(utility)
      X.ChangeProperty(0, windowId, windowType, atomType, 32, type)
      await settled()
    },
    skipTaskbar: () => ask(state, STATE_ADD, skipTaskbar, skipPager, FROM_USER),
    async setClickHeight(height) {
      const area = [0, 0, MAX_SIDE, height ?? MAX_SIDE]
      shape.Rectangles(shape.Op.Set, shape.Kind.Input, windowId, 0, 0, [area])
      await settled()
    }
  }
}

/**
 * Controls the keyboard and the clicks of the app's window on X11 and XWayland. Changes are applied
 * in the order they were asked for. Without an X server the window simply behaves as any other.
 *
 * `isActive` and `onActiveChange` tell whether the window has the keyboard, as the window manager
 * sees it: Electron gets it wrong once a window has been shown without the focus.
 */
export function createLinuxWindow(window, { onActiveChange, open = connect }) {
  let isActive = false
  const setActive = (active) => {
    isActive = active
    if (!window.isDestroyed()) onActiveChange(active)
  }
  const id = window.getNativeWindowHandle().readUInt32LE(0)
  const connection = open(id, setActive).catch((error) => {
    console.warn(`[X11] The window will take the focus when clicked: ${error.message}`)
    window.on('focus', () => setActive(true))
    window.on('blur', () => setActive(false))
    return null
  })
  let queue = connection
  const run = (action) => {
    queue = queue.then(async () => {
      const x = await connection
      if (!x || window.isDestroyed()) return
      await action(x)
    })
    // One failed change must not stop the next ones.
    queue = queue.catch((error) => console.warn(`[X11] ${error.message}`))
    return queue
  }
  run((x) => x.setAsUtility())
  // Electron's own skipTaskbar does nothing on Linux, and hiding a window clears it.
  window.on('show', () => run((x) => x.skipTaskbar()))
  return {
    setAcceptsFocus: (accepts) => run((x) => x.setAcceptsFocus(accepts)),
    isActive: () => isActive,
    async activate() {
      await run((x) => x.activate())
      // Electron drops what is typed until it has asked for the focus itself.
      if (!window.isDestroyed()) window.focus()
    },
    /** Clicks below this height, in physical pixels, go to the program behind; null keeps them all. */
    setClickHeight: (height) => run((x) => x.setClickHeight(height))
  }
}
