// What the Linux session allows. Plain functions, tested without Electron.

/** Commands a second launch hands to the running app, for keyboards the system controls. */
const COMMANDS = ['capture', 'collect', 'toggle', 'focus']

export function isWaylandSession({ platform, env }) {
  return (
    platform === 'linux' && (env.XDG_SESSION_TYPE === 'wayland' || Boolean(env.WAYLAND_DISPLAY))
  )
}

/**
 * Native Wayland lets no program place its own window, keep it on top or know where the pointer is,
 * and the floating hub needs all three. Through XWayland they work. Electron chooses between them
 * before any of our code runs, so the choice has to be in the command line.
 */
export function needsX11Relaunch({ platform, env, argv }) {
  return (
    isWaylandSession({ platform, env }) &&
    Boolean(env.DISPLAY) &&
    !argv.some((argument) => argument.startsWith('--ozone-platform='))
  )
}

/** The action asked for in the command line, as in `datawatch --toggle`; null when there is none. */
export function commandFromArgv(argv) {
  return COMMANDS.find((command) => argv.includes(`--${command}`)) || null
}
