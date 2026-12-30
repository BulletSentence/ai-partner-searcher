/** The monitor where the partner's window is: the choice while the owner picks none. */
export const WINDOW_DISPLAY = 0

/** The monitors from left to right, named the way the owner chooses among them. */
export function describeDisplays(displays) {
  return [...displays]
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
    .map(({ id, label }, index) => ({
      id,
      label: label ? `Monitor ${index + 1}: ${label}` : `Monitor ${index + 1}`
    }))
}

/** The chosen monitor, or the one with the window when none was chosen or it was unplugged. */
export function pickDisplay(displays, chosenId, windowDisplay) {
  return displays.find(({ id }) => id === chosenId) || windowDisplay
}
