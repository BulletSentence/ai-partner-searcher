import assert from 'node:assert/strict'
import test from 'node:test'
import { commandFromArgv, isWaylandSession, needsX11Relaunch } from '../src/main/linuxSession.js'

const wayland = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }

test('only a Linux session on Wayland counts as Wayland', () => {
  assert.equal(isWaylandSession({ platform: 'linux', env: wayland }), true)
  assert.equal(isWaylandSession({ platform: 'linux', env: { XDG_SESSION_TYPE: 'x11' } }), false)
  assert.equal(isWaylandSession({ platform: 'darwin', env: wayland }), false)
})

test('the app starts again through XWayland once, and only where there is one', () => {
  const session = { platform: 'linux', env: wayland, argv: ['datawatch'] }
  assert.equal(needsX11Relaunch(session), true)
  assert.equal(needsX11Relaunch({ ...session, argv: ['datawatch', '--ozone-platform=x11'] }), false)
  assert.equal(needsX11Relaunch({ ...session, env: { ...wayland, DISPLAY: '' } }), false)
})

test('a second launch can carry one known command', () => {
  assert.equal(commandFromArgv(['datawatch', '--ozone-platform=x11', '--toggle']), 'toggle')
  assert.equal(commandFromArgv(['datawatch', '--quit']), null)
})
