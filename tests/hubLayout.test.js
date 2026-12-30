import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HUB_BUTTON,
  boundsNearButton,
  clampButton,
  closedBounds,
  contains,
  defaultButton,
  hubPlacement,
  openBounds
} from '../src/main/hubLayout.js'

const workArea = { x: 0, y: 25, width: 1440, height: 800 }
const isInside = (bounds) =>
  bounds.x >= workArea.x &&
  bounds.y >= workArea.y &&
  bounds.x + bounds.width <= workArea.x + workArea.width &&
  bounds.y + bounds.height <= workArea.y + workArea.height

test('the open hub fits the screen from any corner and keeps the button in place', () => {
  const right = workArea.width - HUB_BUTTON
  const bottom = workArea.y + workArea.height - HUB_BUTTON
  for (const button of [
    { x: 0, y: 25 },
    { x: right, y: 25 },
    { x: 0, y: bottom },
    { x: right, y: bottom },
    defaultButton(workArea)
  ]) {
    const placement = hubPlacement(button, workArea)
    const open = openBounds(button, placement)
    assert.ok(isInside(open))
    const closed = closedBounds(button)
    assert.equal(
      placement.horizontal === 'left' ? open.x + open.width : open.x,
      placement.horizontal === 'left' ? closed.x + closed.width : closed.x
    )
    assert.equal(
      placement.vertical === 'up' ? open.y + open.height : open.y,
      placement.vertical === 'up' ? closed.y + closed.height : closed.y
    )
    assert.ok(isInside(boundsNearButton({ width: 480, height: 460 }, button, workArea)))
  }
})

test('a dragged button never leaves the screen', () => {
  assert.deepEqual(clampButton({ x: -50, y: 5_000 }, workArea), { x: 0, y: 761 })
  assert.equal(contains({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 5 }), false)
})
