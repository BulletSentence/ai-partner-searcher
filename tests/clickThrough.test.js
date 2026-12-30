import assert from 'node:assert/strict'
import test from 'node:test'
import { createClickThrough } from '../src/main/clickThrough.js'

test('clicks go through the window, except on its strip or while it has the keyboard', (t) => {
  const state = { focused: false, ignores: false, pointer: { x: 200, y: 300 } }
  const window = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => state.focused,
    getBounds: () => ({ x: 100, y: 100, width: 480, height: 460 }),
    setIgnoreMouseEvents: (value) => (state.ignores = value)
  }
  const clicks = createClickThrough({ getWindow: () => window, getPointer: () => state.pointer })
  t.after(() => clicks.setStrip(null))
  clicks.setStrip(80)
  assert.equal(state.ignores, true)
  const moveTo = (x, y) => {
    state.pointer = { x, y }
    clicks.update()
    return state.ignores
  }
  assert.equal(moveTo(200, 150), false)
  // Level with the strip, but beside the window.
  assert.equal(moveTo(50, 150), true)
  state.focused = true
  assert.equal(moveTo(200, 300), false)
  state.focused = false
  assert.equal(moveTo(200, 300), true)
  // An open panel needs the whole window.
  clicks.setStrip(null)
  assert.equal(state.ignores, false)
})

test('on Linux the strip is handed over once per change, without following the pointer', () => {
  const heights = []
  let focused = false
  const clicks = createClickThrough({
    getWindow: () => ({ isDestroyed: () => false, isVisible: () => true }),
    getPointer: () => assert.fail('the pointer is unknown here'),
    isFocused: () => focused,
    setClickHeight: (height) => heights.push(height)
  })
  clicks.setStrip(80)
  clicks.update()
  focused = true
  clicks.update()
  focused = false
  clicks.update()
  clicks.setStrip(null)
  assert.deepEqual(heights, [80, null, 80, null])
})
