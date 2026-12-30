// Keeps the newest frame of the screen on Wayland, for the main process (screenStream.js) to use as
// a print. A still screen sends no frames, so the last one is kept until another arrives.

const FIRST_FRAME_MS = 5_000

let track = null
let latest = null
let starting = null
// The owner stopped the sharing in the desktop's own controls.
let hasEnded = false

function stop() {
  track?.stop()
  track = null
  latest?.close()
  latest = null
}

async function start() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 5 } } })
  const [current] = stream.getVideoTracks()
  track = current
  const reader = new window.MediaStreamTrackProcessor({ track: current }).readable.getReader()
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no frame')), FIRST_FRAME_MS)
    const read = async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done || track !== current) {
          value?.close()
          break
        }
        latest?.close()
        latest = value
        clearTimeout(timer)
        resolve()
      }
      // stop() clears the track first; otherwise the end came from outside.
      if (track === current) {
        hasEnded = true
        stop()
      }
    }
    read().catch(reject)
  })
}

/** `forced` is a print the owner asked for, which also resumes a sharing they had stopped. */
async function grab(maxWidth, forced) {
  const wasEnded = hasEnded
  hasEnded = false
  if (wasEnded && !forced) return { reason: 'ended' }
  try {
    if (!latest) {
      starting ||= start().finally(() => (starting = null))
      await starting
    }
    const frame = latest.clone()
    const width = Math.min(maxWidth, frame.displayWidth)
    const height = Math.round((width * frame.displayHeight) / frame.displayWidth)
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d').drawImage(frame, 0, 0, width, height)
    frame.close()
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return { png: new Uint8Array(await blob.arrayBuffer()) }
  } catch (error) {
    stop()
    return { reason: error.name }
  }
}

export function installScreenFrames() {
  window.screenFrames = { grab, stop }
}
