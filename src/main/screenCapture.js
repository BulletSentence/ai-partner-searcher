import { desktopCapturer, nativeImage, screen, systemPreferences } from 'electron'
import Tesseract from 'tesseract.js'
import { pickDisplay } from './displays'

const PARTNER_MAX_WIDTH = 1920
const SIGNATURE_WIDTH = 64
const SIGNATURE_HEIGHT = 36

/**
 * Takes a picture of the chosen screen, or of the one where the app's window is, for the partner
 * mode. It stays in memory only. With the privacy mode on, the picture shows what is behind the app's window; with it
 * off, the window is blacked out, so its answers are never read back.
 * @returns {Promise<{image: {mimeType: string, data: string}, signature: number[]}>}
 */
export async function captureScreenForPartner(window, displayId) {
  if (
    process.platform === 'darwin' &&
    ['denied', 'restricted'].includes(systemPreferences.getMediaAccessStatus('screen'))
  ) {
    throw new Error(
      'Sem permissão para ver a tela. Libere o DataWatch em Ajustes do Sistema › Privacidade e Segurança › Gravação de Tela e reabra o app.'
    )
  }
  const windowBounds = window.getBounds()
  const displays = screen.getAllDisplays()
  const display = pickDisplay(displays, displayId, screen.getDisplayMatching(windowBounds))
  const width = Math.min(PARTNER_MAX_WIDTH, Math.round(display.size.width * display.scaleFactor))
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width, height: Math.round((width * display.size.height) / display.size.width) }
  })
  // With several monitors, another one's picture must never be sent in place of the right one.
  const source =
    sources.find(({ display_id: id }) => id === String(display.id)) ||
    (displays.length === 1 ? sources[0] : null)
  if (!source || source.thumbnail.isEmpty()) throw new Error('Não foi possível ver a tela.')

  const size = source.thumbnail.getSize()
  const pixels = source.thumbnail.toBitmap()
  const scaleX = size.width / display.bounds.width
  const scaleY = size.height / display.bounds.height
  const area = {
    left: Math.max(0, Math.floor((windowBounds.x - display.bounds.x) * scaleX)),
    top: Math.max(0, Math.floor((windowBounds.y - display.bounds.y) * scaleY)),
    right: Math.min(
      size.width,
      Math.ceil((windowBounds.x + windowBounds.width - display.bounds.x) * scaleX)
    ),
    bottom: Math.min(
      size.height,
      Math.ceil((windowBounds.y + windowBounds.height - display.bounds.y) * scaleY)
    )
  }
  const isWindowInPicture =
    window.isVisible() && !window.isMinimized() && !window.isContentProtected()
  if (isWindowInPicture && area.right > area.left) {
    for (let y = area.top; y < area.bottom; y += 1) {
      const row = y * size.width * 4
      pixels.fill(0, row + area.left * 4, row + area.right * 4)
      for (let x = area.left; x < area.right; x += 1) pixels[row + x * 4 + 3] = 255
    }
  }
  const picture = nativeImage.createFromBitmap(pixels, size)

  const small = picture
    .resize({ width: SIGNATURE_WIDTH, height: SIGNATURE_HEIGHT, quality: 'good' })
    .toBitmap()
  const signature = Array.from({ length: SIGNATURE_WIDTH * SIGNATURE_HEIGHT }, (_, index) => {
    const left = (index % SIGNATURE_WIDTH) * (size.width / SIGNATURE_WIDTH)
    const top = Math.floor(index / SIGNATURE_WIDTH) * (size.height / SIGNATURE_HEIGHT)
    const isCovered =
      isWindowInPicture &&
      left + size.width / SIGNATURE_WIDTH > area.left &&
      left < area.right &&
      top + size.height / SIGNATURE_HEIGHT > area.top &&
      top < area.bottom
    if (isCovered) return -1
    return (small[index * 4] + small[index * 4 + 1] + small[index * 4 + 2]) / 3
  })
  return {
    image: { mimeType: 'image/jpeg', data: picture.toJPEG(82).toString('base64') },
    signature
  }
}

/**
 * Captures the primary screen and extracts text using Tesseract.js OCR.
 * @returns {Promise<string>} The extracted text string.
 */
export async function captureScreenAndExtractText() {
  try {
    // 1. Fetch screen sources with 1920x1080 resolution
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1920, height: 1080 }
    })

    const primarySource = sources[0]
    if (!primarySource) {
      throw new Error('No screen source detected.')
    }

    // 2. Convert thumbnail image to a data URL format
    const dataUrl = primarySource.thumbnail.toDataURL()

    // 3. Run Tesseract OCR on the data URL image
    const {
      data: { text }
    } = await Tesseract.recognize(dataUrl, 'eng')

    return text ? text.trim() : ''
  } catch (err) {
    console.error(`[Screen Capture] OCR extraction failed: ${err.message}`)
    return ''
  }
}
