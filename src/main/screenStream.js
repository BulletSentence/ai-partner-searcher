import { desktopCapturer, nativeImage } from 'electron'

// On Wayland every print would open the desktop's window asking what to share. So the owner
// authorises the screen once and the page keeps the stream open (see screenFrames.js there); each
// print is its latest frame. The desktop shows its own "screen being shared" sign meanwhile.

const lasting = (message) => Object.assign(new Error(message), { lasting: true })

export function createScreenStream(getWindow) {
  // What the owner chose. Capturing it again does not ask again while the app is open.
  let source = null
  let isRefused = false

  /** Answers the page's request to capture the screen. */
  async function chooseSource(_request, callback) {
    try {
      if (!source) {
        const [chosen] = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 0, height: 0 }
        })
        source = chosen || null
      }
    } catch (error) {
      console.warn(`[Screen] ${error.message}`)
    }
    isRefused = !source
    callback(source ? { video: source } : null)
  }

  const run = (code) => getWindow().webContents.executeJavaScript(code, true)

  return {
    attach: (session) =>
      session.setDisplayMediaRequestHandler(chooseSource, { useSystemPicker: false }),
    /** @returns {Promise<Electron.NativeImage>} */
    async grab(maxWidth, { forced = false } = {}) {
      const { png, reason } = await run(
        `window.screenFrames.grab(${Number(maxWidth)}, ${forced === true})`
      )
      if (png) return nativeImage.createFromBuffer(Buffer.from(png))
      if (reason === 'ended') {
        throw lasting(
          'O compartilhamento da tela foi encerrado. Retome ou tire um print para voltar.'
        )
      }
      if (isRefused) {
        throw lasting(
          'A tela não foi liberada. Retome ou tire um print e escolha a tela na janela do sistema.'
        )
      }
      throw new Error('Não foi possível ver a tela.')
    },
    stop() {
      const window = getWindow()
      if (window && !window.isDestroyed()) run('window.screenFrames?.stop()').catch(() => {})
    },
    /** The next print asks which screen to share. */
    forget() {
      source = null
      this.stop()
    }
  }
}
