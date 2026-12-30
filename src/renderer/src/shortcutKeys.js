const ARROWS = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' }

const MAC_SYMBOLS = {
  CommandOrControl: '⌘',
  Command: '⌘',
  Control: '⌃',
  Alt: '⌥',
  Shift: '⇧'
}
const OTHER_NAMES = { CommandOrControl: 'Ctrl', Control: 'Ctrl', Command: 'Win' }
const KEY_NAMES = { Space: 'Espaço', Up: '↑', Down: '↓', Left: '←', Right: '→' }

/** The pressed keys in Electron's format; null while only modifiers, or an unusable key, are down. */
export function acceleratorFromEvent({ key, code, metaKey, ctrlKey, altKey, shiftKey }) {
  let name = null
  // Option changes the letter a key types on the Mac; then the position of the key says which it is.
  if (/^[a-z]$/i.test(key)) name = key.toUpperCase()
  else if (/^Key[A-Z]$/.test(code)) name = code.slice(3)
  else if (/^Digit\d$/.test(code)) name = code.slice(5)
  else if (/^F\d{1,2}$/.test(key)) name = key
  else if (code === 'Space') name = 'Space'
  // Mac keyboards that have this key call it Help.
  else if ([key, code].some((value) => value === 'Insert' || value === 'Help')) name = 'Insert'
  else name = ARROWS[key] || null
  if (!name) return null
  return [metaKey && 'Command', ctrlKey && 'Control', altKey && 'Alt', shiftKey && 'Shift', name]
    .filter(Boolean)
    .join('+')
}

/** The shortcut as the owner reads it: ⇧⌘S on the Mac, Ctrl+Shift+S elsewhere. */
export function shortcutLabel(accelerator, isMac) {
  if (!accelerator) return 'Nenhum'
  const parts = accelerator.split('+')
  const key = parts.pop()
  const keyName = KEY_NAMES[key] || key
  if (!isMac) return [...parts.map((part) => OTHER_NAMES[part] || part), keyName].join('+')
  const order = '⌃⌥⇧⌘'
  const symbols = parts.map((part) => MAC_SYMBOLS[part])
  return symbols.sort((a, b) => order.indexOf(a) - order.indexOf(b)).join('') + keyName
}
