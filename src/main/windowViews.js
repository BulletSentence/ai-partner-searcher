import { ipcMain, screen } from 'electron'
import {
  boundsNearButton,
  centeredBounds,
  clampButton,
  closedBounds,
  contains,
  defaultButton,
  hubPlacement,
  openBounds
} from './hubLayout.js'

// The app has one window that changes shape: the small floating hub, or the window of a mode.
const VIEW_SIZES = {
  // 520 is short enough that the answers panel shows only the current answer (below 540 px);
  // making the window taller reveals the previous one or two.
  meeting: { width: 900, height: 520 },
  partner: { width: 480, height: 460 }
}
// Below this the forms stop fitting; the layout adapts to anything larger.
const MIN_WIDTH = 420
const MIN_HEIGHT = 360
const HOVER_POLL_MS = 100
const CLOSE_DELAY_MS = 350
// The page pins the button to its corner before the window grows, and fades out before it shrinks.
const GROW_DELAY_MS = 40
const SHRINK_DELAY_MS = 140

let window = null
let view = 'hub'
let button = null
let placement = { vertical: 'up', horizontal: 'left' }
let isOpen = false
// The pointer has been over the open hub: only then does moving away close it.
let seenInside = false
let outsideSince = 0
let waitForLeave = false
let dragOffset = null
// On Linux the pointer's position is only known over the app's own windows, so it seems to stay
// where it left them; there the page says whether the pointer is over it.
const usesPageHover = process.platform === 'linux'
let isPageHovered = false
let hoverTimer = null
let resizeTimer = null
const savedBounds = {}

function workAreaAt(point) {
  return screen.getDisplayNearestPoint(point).workArea
}

/** True while the window is the floating button, whose size only the hub may change. */
export function isHubView() {
  return view === 'hub'
}

/** Bounds the hub window should be created with. */
export function initialHubBounds() {
  button = defaultButton(screen.getPrimaryDisplay().workArea)
  return closedBounds(button)
}

function publishHub() {
  if (window && !window.isDestroyed()) {
    window.webContents.send('hub-state', { open: isOpen, ...placement })
  }
}

function applyBoundsLater(bounds, delay) {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    if (view === 'hub' && window && !window.isDestroyed()) window.setBounds(bounds)
  }, delay)
}

function openHub() {
  if (isOpen || view !== 'hub') return
  // Screens may have been unplugged or rearranged since the last time.
  button = clampButton(button, workAreaAt(button))
  placement = hubPlacement(button, workAreaAt(button))
  isOpen = true
  seenInside = false
  outsideSince = 0
  publishHub()
  applyBoundsLater(openBounds(button, placement), GROW_DELAY_MS)
}

function closeHub({ immediate = false } = {}) {
  if (!isOpen) return
  isOpen = false
  publishHub()
  applyBoundsLater(closedBounds(button), immediate ? 0 : SHRINK_DELAY_MS)
}

// The pointer is polled instead of relying on the page's hover events, which are not reliable
// while another app has the focus or while the window is changing size.
function checkHover() {
  if (view !== 'hub' || dragOffset || !window || window.isDestroyed() || !window.isVisible()) return
  const inside = usesPageHover
    ? isPageHovered
    : contains(
        isOpen ? openBounds(button, placement) : closedBounds(button),
        screen.getCursorScreenPoint()
      )
  if (!inside) waitForLeave = false
  if (!isOpen) {
    if (inside && !waitForLeave) openHub()
    return
  }
  if (inside) {
    seenInside = true
    outsideSince = 0
  } else if (seenInside) {
    outsideSince ||= Date.now()
    if (Date.now() - outsideSince >= CLOSE_DELAY_MS) closeHub()
  }
}

function showView(next) {
  if (!window || window.isDestroyed()) return
  const previous = view
  if (window.isMaximized()) window.unmaximize()
  if (previous !== 'hub' && previous !== next) savedBounds[previous] = window.getBounds()
  view = next
  clearTimeout(resizeTimer)
  clearInterval(hoverTimer)
  isOpen = false
  dragOffset = null

  if (next === 'hub') {
    button = clampButton(button, workAreaAt(button))
    placement = hubPlacement(button, workAreaAt(button))
    // The hub may appear under the pointer that clicked "Início"; it opens on the next hover.
    waitForLeave = true
    // A meeting collapsed into the hub may have been letting clicks through.
    window.setIgnoreMouseEvents(false)
    window.setMinimumSize(1, 1)
    window.setResizable(false)
    window.setHasShadow(false)
    window.setBounds(closedBounds(button))
    publishHub()
    hoverTimer = setInterval(checkHover, HOVER_POLL_MS)
    return
  }

  if (previous === next) return
  const workArea = workAreaAt(button)
  const bounds =
    savedBounds[next] ||
    (next === 'partner'
      ? boundsNearButton(VIEW_SIZES.partner, button, workArea)
      : centeredBounds(VIEW_SIZES.meeting, workArea))
  window.setResizable(true)
  window.setHasShadow(true)
  window.setBounds(bounds)
  window.setMinimumSize(MIN_WIDTH, MIN_HEIGHT)
}

/** Connects the window to the hub; `onChange` hears about every change of view. */
export function attachWindowViews(browserWindow, onChange) {
  window = browserWindow
  view = 'hub'
  window.on('closed', () => {
    clearInterval(hoverTimer)
    clearTimeout(resizeTimer)
    window = null
  })

  ipcMain.removeHandler('set-view')
  ipcMain.handle('set-view', (_event, next) => {
    const target = next in VIEW_SIZES ? next : 'hub'
    showView(target)
    onChange?.(target)
    return target
  })
  for (const channel of [
    'hub-hover',
    'hub-press',
    'hub-drag-start',
    'hub-drag-move',
    'hub-drag-end'
  ]) {
    ipcMain.removeAllListeners(channel)
  }
  ipcMain.on('hub-hover', (_event, hovered) => {
    isPageHovered = hovered === true
  })
  // Hovering already opens the hub; the press serves the keyboard and systems that do not
  // report the pointer position.
  ipcMain.on('hub-press', () => {
    if (!isOpen) openHub()
    else if (!seenInside) closeHub()
  })
  ipcMain.on('hub-drag-start', () => {
    if (view !== 'hub') return
    const pointer = screen.getCursorScreenPoint()
    dragOffset = { x: pointer.x - button.x, y: pointer.y - button.y }
    closeHub({ immediate: true })
  })
  ipcMain.on('hub-drag-move', () => {
    if (view !== 'hub' || !dragOffset || !window) return
    const pointer = screen.getCursorScreenPoint()
    button = clampButton(
      { x: pointer.x - dragOffset.x, y: pointer.y - dragOffset.y },
      workAreaAt(pointer)
    )
    clearTimeout(resizeTimer)
    window.setBounds(closedBounds(button))
  })
  ipcMain.on('hub-drag-end', () => {
    dragOffset = null
    waitForLeave = true
  })
}
