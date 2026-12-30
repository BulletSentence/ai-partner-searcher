import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bindPortalShortcuts,
  fromTriggerDescription,
  toPortalTrigger
} from '../src/main/shortcutsPortal.js'

/** A desktop that answers each request the way the portal does: with a signal, after the call. */
function fakeBus({ refuses = false } = {}) {
  let signal = null
  const bus = {
    name: ':1.7',
    calls: [],
    emit: (member, body, path = '') => signal({ member, body, path }),
    onSignal: async (callback) => {
      signal = callback
    },
    call: async (_iface, member, _signature, body) => {
      bus.calls.push([member, body])
      if (member === 'Register') throw new Error('older portal')
      const isSession = member === 'CreateSession'
      const token = isSession ? 'datawatch_session' : 'datawatch_bind'
      const results = isSession
        ? { session_handle: '/session/1' }
        : { shortcuts: [['toggle', { trigger_description: 'Press <Control><Alt>h' }]] }
      const path = `/org/freedesktop/portal/desktop/request/1_7/${token}`
      setImmediate(() => bus.emit('Response', [!isSession && refuses ? 1 : 0, results], path))
    }
  }
  return bus
}

test('shortcuts are translated to the portal and back', () => {
  assert.equal(toPortalTrigger('Control+Alt+H'), 'CTRL+ALT+h')
  assert.equal(toPortalTrigger('CommandOrControl+Shift+S'), 'CTRL+SHIFT+s')
  assert.equal(toPortalTrigger('Insert'), 'Insert')
  assert.equal(fromTriggerDescription('Press <Control><Alt>h'), 'Control+Alt+H')
  assert.equal(fromTriggerDescription('Ctrl+Alt+H'), 'Ctrl+Alt+H')
  assert.equal(fromTriggerDescription(''), '')
})

test('the desktop keeps the shortcuts and calls the action of the one pressed', async () => {
  const bus = fakeBus()
  const pressed = []
  const shortcuts = await bindPortalShortcuts({
    bus,
    appId: 'com.example.app',
    saved: { collect: '' },
    actions: { toggle: () => pressed.push('toggle') }
  })
  // One the owner removed is not asked for.
  const [, [, wanted]] = bus.calls.find(([member]) => member === 'BindShortcuts')
  assert.deepEqual(wanted.map(([id]) => id).sort(), ['capture', 'focus', 'toggle'])
  assert.equal(shortcuts.get().toggle, 'Control+Alt+H')

  bus.emit('Activated', ['/session/1', 'toggle'])
  bus.emit('Activated', ['/session/of-another-app', 'toggle'])
  assert.deepEqual(pressed, ['toggle'])

  bus.emit('ShortcutsChanged', ['/session/1', [['toggle', { trigger_description: 'F9' }]]])
  assert.equal(shortcuts.get().toggle, 'F9')
})

test('a refusal in the desktop window is reported', async () => {
  await assert.rejects(
    bindPortalShortcuts({ bus: fakeBus({ refuses: true }), appId: 'x', actions: {} }),
    /recusado/
  )
})
