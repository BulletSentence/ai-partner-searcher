import { app } from 'electron'
import { commandFromArgv, needsX11Relaunch } from './linuxSession.js'

// Runs before the rest of the app: decides whether this process is the one that stays.

const { platform, env, argv } = process
const command = commandFromArgv(argv)
let isStaying = true

if (platform === 'linux') {
  // Opening the app again brings its window back, which matters where there is no tray (GNOME).
  isStaying = app.requestSingleInstanceLock({ command })
  // In development the npm script passes the switch; a relaunch would end `electron-vite dev`.
  if (isStaying && app.isPackaged && needsX11Relaunch({ platform, env, argv })) {
    isStaying = false
    app.releaseSingleInstanceLock()
    app.relaunch({
      // The mounted AppImage goes away with this process; its file does not.
      execPath: env.APPIMAGE || process.execPath,
      args: [...argv.slice(1), '--ozone-platform=x11']
    })
  }
  if (!isStaying) app.exit(0)
}

/** False in a process that is only handing over to another one. */
export const isMainInstance = isStaying

/** Calls back when the app is launched again, with the command it was given, or null. */
export function onSecondLaunch(callback) {
  if (platform !== 'linux') return
  app.on('second-instance', (_event, _argv, _directory, data) => callback(data?.command || null))
}
