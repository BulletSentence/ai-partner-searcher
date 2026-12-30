// The window normally leaves the keyboard with the program in use (windowFocus.js in the main
// process). Whatever needs typing asks for it here.
const TYPING =
  'textarea, input:not([type="checkbox"], [type="radio"], [type="range"]), .shortcut-keys'

export function installFocusOnDemand() {
  document.addEventListener('pointerdown', (event) => {
    if (event.target.closest?.(TYPING)) window.api.holdFocus()
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') window.api.releaseFocus()
  })
  // Taken with the shortcut: the keys should land in the question field, when there is one.
  window.api.onFocusTaken(() => {
    if (document.activeElement?.matches(TYPING)) return
    document.querySelector('[data-question-field]')?.focus()
  })
}
