/**
 * Keeps the keyboard in the program the owner is working in: clicks work on the DataWatch window
 * without giving it the focus. It takes the focus only when asked (a text field, the shortcut) and
 * goes back to refusing it as soon as the focus leaves.
 * `getLinuxWindow` gives the control of linuxWindow.js, for the systems where Electron has none.
 */
export function createFocusKeeper(getWindow, getLinuxWindow = () => null) {
  let isEnabled = true

  function setFocusable(window, focusable) {
    const linux = getLinuxWindow()
    if (linux) linux.setAcceptsFocus(focusable)
    else window.setFocusable(focusable)
  }

  const isFocused = (window) => {
    const linux = getLinuxWindow()
    return linux ? linux.isActive() : window.isFocused()
  }

  const usableWindow = () => {
    const window = getWindow()
    return window && !window.isDestroyed() ? window : null
  }

  function hold() {
    const window = usableWindow()
    if (!window) return
    if (!window.isVisible()) window.showInactive()
    setFocusable(window, true)
    const linux = getLinuxWindow()
    if (linux) linux.activate()
    else window.focus()
  }

  function release() {
    const window = usableWindow()
    if (!window) return
    const linux = getLinuxWindow()
    if (linux && isEnabled) {
      if (!isFocused(window)) return
      // Linux desktops give the keyboard back to the previous program only when a window goes away.
      linux.setAcceptsFocus(false).then(() => {
        if (window.isDestroyed() || !window.isVisible()) return
        window.hide()
        window.showInactive()
      })
      return
    }
    window.blur()
    if (isEnabled) setFocusable(window, false)
  }

  return {
    hold,
    release,
    isFocused() {
      const window = usableWindow()
      return Boolean(window) && isFocused(window)
    },
    /** Returns true when the window now has the keyboard. */
    toggle() {
      const window = usableWindow()
      if (!window) return false
      const takes = !isFocused(window)
      if (takes) hold()
      else release()
      return takes
    },
    /** The focus went to another program, by a click or by release(). */
    onBlur() {
      const window = usableWindow()
      if (isEnabled && window) setFocusable(window, false)
    },
    setEnabled(enabled) {
      // Settings are saved while the owner types: only a real change may touch the focus.
      if (enabled === isEnabled) return
      isEnabled = enabled
      const window = usableWindow()
      if (!window) return
      if (!enabled) setFocusable(window, true)
      else if (!isFocused(window)) setFocusable(window, false)
    }
  }
}
