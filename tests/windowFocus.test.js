import assert from 'node:assert/strict'
import test from 'node:test'
import { createFocusKeeper } from '../src/main/windowFocus.js'

test('on Linux the focus is asked from the X server and given back by leaving the screen', async () => {
  const calls = []
  let isActive = false
  const window = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => assert.fail('Electron does not know it here'),
    hide: () => calls.push('hide'),
    showInactive: () => calls.push('show')
  }
  const linux = {
    isActive: () => isActive,
    setAcceptsFocus: async (accepts) => calls.push(`accepts ${accepts}`),
    activate: async () => calls.push('activate')
  }
  const focus = createFocusKeeper(
    () => window,
    () => linux
  )
  // Nothing to give back: the window must not blink.
  focus.release()
  assert.deepEqual(calls, [])

  assert.equal(focus.toggle(), true)
  assert.deepEqual(calls.splice(0), ['accepts true', 'activate'])
  isActive = true
  assert.equal(focus.toggle(), false)
  await new Promise(setImmediate)
  assert.deepEqual(calls, ['accepts false', 'hide', 'show'])
})
