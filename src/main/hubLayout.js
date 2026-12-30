// Where the floating hub sits and which way its bubbles open. Plain geometry, tested without Electron.

/** The button's own square; the closed hub window is exactly this size. */
export const HUB_BUTTON = 64
export const HUB_OPEN_WIDTH = 230
export const HUB_OPEN_HEIGHT = 272
const EDGE_MARGIN = 24

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max))

/** Keeps the button whole inside the usable area of the screen. */
export function clampButton({ x, y }, workArea) {
  return {
    x: Math.round(clamp(x, workArea.x, workArea.x + workArea.width - HUB_BUTTON)),
    y: Math.round(clamp(y, workArea.y, workArea.y + workArea.height - HUB_BUTTON))
  }
}

export function defaultButton(workArea) {
  return clampButton(
    {
      x: workArea.x + workArea.width - HUB_BUTTON - EDGE_MARGIN,
      y: workArea.y + workArea.height - HUB_BUTTON - EDGE_MARGIN
    },
    workArea
  )
}

/** The corner of the open window that holds the button: the bubbles go to the side with room. */
export function hubPlacement({ x, y }, workArea) {
  return {
    vertical: y - workArea.y >= HUB_OPEN_HEIGHT - HUB_BUTTON ? 'up' : 'down',
    horizontal: x - workArea.x >= HUB_OPEN_WIDTH - HUB_BUTTON ? 'left' : 'right'
  }
}

export function closedBounds({ x, y }) {
  return { x, y, width: HUB_BUTTON, height: HUB_BUTTON }
}

/** The open window grows away from the button, which stays at the same place on the screen. */
export function openBounds({ x, y }, { vertical, horizontal }) {
  return {
    x: horizontal === 'left' ? x + HUB_BUTTON - HUB_OPEN_WIDTH : x,
    y: vertical === 'up' ? y + HUB_BUTTON - HUB_OPEN_HEIGHT : y,
    width: HUB_OPEN_WIDTH,
    height: HUB_OPEN_HEIGHT
  }
}

export function contains(bounds, point) {
  return (
    point.x >= bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y < bounds.y + bounds.height
  )
}

/** A window of the given size centred on the screen, shrunk if the screen is smaller. */
export function centeredBounds({ width, height }, workArea) {
  const fitted = {
    width: Math.min(width, workArea.width),
    height: Math.min(height, workArea.height)
  }
  return {
    x: Math.round(workArea.x + (workArea.width - fitted.width) / 2),
    y: Math.round(workArea.y + (workArea.height - fitted.height) / 2),
    ...fitted
  }
}

/** A window next to where the hub was, so the chosen mode opens where the user was looking. */
export function boundsNearButton({ width, height }, button, workArea) {
  const fitted = {
    width: Math.min(width, workArea.width),
    height: Math.min(height, workArea.height)
  }
  const { vertical, horizontal } = hubPlacement(button, workArea)
  const x = horizontal === 'left' ? button.x + HUB_BUTTON - fitted.width : button.x
  const y = vertical === 'up' ? button.y + HUB_BUTTON - fitted.height : button.y
  return {
    x: Math.round(clamp(x, workArea.x, workArea.x + workArea.width - fitted.width)),
    y: Math.round(clamp(y, workArea.y, workArea.y + workArea.height - fitted.height)),
    ...fitted
  }
}
