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

/**
 * The monitor in a picture that does not say which one it is, judged by its proportions; the one with
 * the window wins a tie, because its area has to be blacked out. Null when none matches.
 */
export function matchDisplay(displays, size, windowDisplay) {
  const ratio = size.width / size.height
  const fits = ({ bounds }) => Math.abs(bounds.width / bounds.height / ratio - 1) < 0.01
  return fits(windowDisplay) ? windowDisplay : displays.find(fits) || null
}

/** The chosen monitor, or the one with the window when none was chosen or it was unplugged. */
export function pickDisplay(displays, chosenId, windowDisplay) {
  return displays.find(({ id }) => id === chosenId) || windowDisplay
}
