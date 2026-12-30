const POLL_MS = 50

/**
 * Lets clicks go through the window to the program behind it, except on the strip with its buttons.
 * A window that ignores the mouse hears nothing from it, so the pointer is polled to know when it
 * reaches the strip. While the window has the keyboard, all of it takes clicks.
 * Linux does not tell where the pointer is outside the app, but there the X server itself can keep
 * the strip: `setClickHeight` receives its height, or null for the whole window.
 */
export function createClickThrough({
  getWindow,
  getPointer,
  isFocused = () => getWindow().isFocused(),
  setClickHeight = null
}) {
  // Height of the strip at the top; null when the whole window takes clicks.
  let stripHeight = null
  let isPassing = false
  let clickHeight = null
  let timer = null

  function update() {
    const window = getWindow()
    if (!window || window.isDestroyed() || !window.isVisible()) return
    let passes = stripHeight !== null && !isFocused()
    if (setClickHeight) {
      const height = passes ? stripHeight : null
      if (height !== clickHeight) setClickHeight(height)
      clickHeight = height
      return
    }
    if (passes) {
      const pointer = getPointer()
      const { x, y, width } = window.getBounds()
      const isOverStrip =
        pointer.x >= x && pointer.x < x + width && pointer.y >= y && pointer.y < y + stripHeight
      passes = !isOverStrip
    }
    if (passes === isPassing) return
    isPassing = passes
    window.setIgnoreMouseEvents(passes)
  }

  return {
    update,
    setStrip(height) {
      stripHeight = Number.isFinite(height) && height > 0 ? height : null
      clearInterval(timer)
      timer = stripHeight === null || setClickHeight ? null : setInterval(update, POLL_MS)
      update()
    }
  }
}
