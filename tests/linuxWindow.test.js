import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createLinuxWindow, withInputHint, withTakeFocus } from '../src/main/linuxWindow.js'

const atoms = (...values) => {
  const buffer = Buffer.alloc(values.length * 4)
  values.forEach((value, index) => buffer.writeUInt32LE(value, index * 4))
  return buffer
}

function fakeWindow() {
  const window = new EventEmitter()
  window.calls = []
  window.isDestroyed = () => false
  window.focus = () => window.calls.push('focus')
  window.getNativeWindowHandle = () => atoms(42)
  return window
}

test('the wish for the keyboard changes without losing the other hints', () => {
  const refused = withInputHint(atoms(2, 1, 3), false)
  assert.deepEqual(
    [0, 4, 8].map((at) => refused.readUInt32LE(at)),
    [3, 0, 3]
  )
  assert.equal(withInputHint(null, true).readUInt32LE(4), 1)
})

test('WM_TAKE_FOCUS is added once and removed', () => {
  assert.deepEqual(withTakeFocus(atoms(5, 9), 9, true), atoms(5, 9))
  assert.deepEqual(withTakeFocus(atoms(5, 9), 9, false), atoms(5))
  assert.deepEqual(withTakeFocus(undefined, 9, true), atoms(9))
})

test('changes follow the order asked for, and a failed one does not stop the next', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const window = fakeWindow()
  const calls = window.calls
  let id = 0
  const linux = createLinuxWindow(window, {
    onActiveChange: () => {},
    open: async (windowId) => {
      id = windowId
      return {
        setAsUtility: async () => calls.push('utility'),
        skipTaskbar: async () => calls.push('taskbar'),
        setAcceptsFocus: async (accepts) => calls.push(`accepts ${accepts}`),
        activate: async () => calls.push('activate'),
        setClickHeight: async () => {
          throw new Error('window gone')
        }
      }
    }
  })
  window.emit('show')
  linux.setClickHeight(80)
  linux.setAcceptsFocus(true)
  await linux.activate()
  assert.equal(id, 42)
  assert.deepEqual(calls, ['utility', 'taskbar', 'accepts true', 'activate', 'focus'])
})

test('the window manager says who has the keyboard; without an X server, Electron does', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const changes = []
  const onActiveChange = (active) => changes.push(active)
  let report = null
  const managed = createLinuxWindow(fakeWindow(), {
    onActiveChange,
    open: async (_id, setActive) => {
      report = setActive
      return { setAsUtility: async () => {} }
    }
  })
  report(true)
  assert.equal(managed.isActive(), true)

  const window = fakeWindow()
  const alone = createLinuxWindow(window, {
    onActiveChange,
    open: async () => {
      throw new Error('no display')
    }
  })
  await alone.setAcceptsFocus(true)
  window.emit('focus')
  assert.equal(alone.isActive(), true)
  window.emit('blur')
  assert.equal(alone.isActive(), false)
  assert.deepEqual(changes, [true, true, false])
})
