// The system draws `title` tooltips in a window of its own, which the privacy mode does not cover:
// they would show up in a screen share. This draws the same text inside the page instead.
const SHOW_DELAY_MS = 500
const MARGIN = 6

export function installPageTooltips() {
  const tip = document.createElement('div')
  tip.className = 'page-tooltip'
  tip.setAttribute('aria-hidden', 'true')
  document.body.append(tip)

  let target = null
  let text = ''
  let timer = null

  const show = () => {
    if (!target?.isConnected) return
    tip.textContent = text
    tip.classList.add('is-visible')
    const anchor = target.getBoundingClientRect()
    const left = Math.min(anchor.left, window.innerWidth - tip.offsetWidth - MARGIN)
    const below = anchor.bottom + MARGIN
    const fitsBelow = below + tip.offsetHeight <= window.innerHeight - MARGIN
    tip.style.left = `${Math.max(MARGIN, left)}px`
    tip.style.top = `${fitsBelow ? below : Math.max(MARGIN, anchor.top - tip.offsetHeight - MARGIN)}px`
  }

  // The title is taken away only while the pointer is over the element, and React may set it again.
  const takeTitle = () => {
    const title = target?.getAttribute('title')
    if (!title) return
    text = title
    target.removeAttribute('title')
    if (tip.classList.contains('is-visible')) show()
  }
  const observer = new MutationObserver(takeTitle)

  const release = () => {
    clearTimeout(timer)
    observer.disconnect()
    tip.classList.remove('is-visible')
    if (target && !target.hasAttribute('title')) target.setAttribute('title', text)
    target = null
  }

  document.addEventListener('pointerover', (event) => {
    if (target?.contains(event.target)) {
      if (!event.target.closest('[title]')) return
    }
    release()
    target = event.target.closest?.('[title]') || null
    if (!target) return
    takeTitle()
    observer.observe(target, { attributes: true, attributeFilter: ['title'] })
    timer = setTimeout(show, SHOW_DELAY_MS)
  })
  document.documentElement.addEventListener('pointerleave', release)
  document.addEventListener('pointerdown', () => {
    clearTimeout(timer)
    tip.classList.remove('is-visible')
  })
}
