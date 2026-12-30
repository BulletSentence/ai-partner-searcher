import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WINDOW_DISPLAY,
  describeDisplays,
  matchDisplay,
  pickDisplay
} from '../src/main/displays.js'

const builtIn = { id: 1, label: 'Tela integrada', bounds: { x: 0, y: 0 } }
const external = { id: 7, label: '', bounds: { x: -1920, y: 0 } }

test('monitors are listed from left to right, with their names when known', () => {
  assert.deepEqual(describeDisplays([builtIn, external]), [
    { id: 7, label: 'Monitor 1' },
    { id: 1, label: 'Monitor 2: Tela integrada' }
  ])
})

test('the chosen monitor is used; none or an unplugged one means the one with the window', () => {
  assert.equal(pickDisplay([builtIn, external], 7, builtIn), external)
  assert.equal(pickDisplay([builtIn, external], WINDOW_DISPLAY, builtIn), builtIn)
  assert.equal(pickDisplay([builtIn], 7, builtIn), builtIn)
})

test('a picture that names no monitor is matched by its proportions', () => {
  const wide = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const tall = { id: 2, bounds: { x: 1920, y: 0, width: 1080, height: 1920 } }
  assert.equal(matchDisplay([wide, tall], { width: 1280, height: 720 }, tall), wide)
  assert.equal(matchDisplay([wide, tall], { width: 720, height: 1280 }, tall), tall)
  // A single window was shared.
  assert.equal(matchDisplay([wide, tall], { width: 500, height: 500 }, wide), null)
})
