/**
 * Keeps the keyboard in the program the owner is working in: clicks work on the DataWatch window
 * without giving it the focus. It takes the focus only when asked (a text field, the shortcut) and
 * goes back to refusing it as soon as the focus leaves.
 */
export function createFocusKeeper(getWindow) {
  let isEnabled = true

  const usableWindow = () => {
    const window = getWindow()
    return window && !window.isDestroyed() ? window : null
  }

  function hold() {
    const window = usableWindow()
    if (!window) return
    if (!window.isVisible()) window.showInactive()
    window.setFocusable(true)
    window.focus()
  }

  function release() {
    const window = usableWindow()
    if (!window) return
    window.blur()
    if (isEnabled) window.setFocusable(false)
  }

  return {
    hold,
    release,
    /** Returns true when the window now has the keyboard. */
    toggle() {
      const window = usableWindow()
      if (!window) return false
      const takes = !window.isFocused()
      if (takes) hold()
      else release()
      return takes
    },
    /** The focus went to another program, by a click or by release(). */
    onBlur() {
      if (isEnabled) usableWindow()?.setFocusable(false)
    },
    setEnabled(enabled) {
      // Settings are saved while the owner types: only a real change may touch the focus.
      if (enabled === isEnabled) return
      isEnabled = enabled
      const window = usableWindow()
      if (!window) return
      if (!enabled) window.setFocusable(true)
      else if (!window.isFocused()) window.setFocusable(false)
    }
  }
}
