import assert from 'node:assert/strict'
import test from 'node:test'
import { createFocusKeeper } from '../src/main/windowFocus.js'
import { DEFAULT_SHORTCUTS, createShortcuts, isValidShortcut } from '../src/main/shortcuts.js'
import { acceleratorFromEvent, shortcutLabel } from '../src/renderer/src/shortcutKeys.js'

function setup(refused = []) {
  const active = new Map()
  const fired = []
  const registry = {
    register: (keys, action) => {
      if (refused.includes(keys)) return false
      active.set(keys, action)
      return true
    },
    unregister: (keys) => active.delete(keys)
  }
  const shortcuts = createShortcuts({
    registry,
    actions: {
      capture: () => fired.push('capture'),
      collect: () => fired.push('collect'),
      toggle: () => fired.push('toggle'),
      focus: () => fired.push('focus')
    },
    isMac: true
  })
  return { active, fired, shortcuts, keys: () => [...active.keys()].sort() }
}

test('only combinations that do not break typing or copying are accepted', () => {
  for (const good of [
    'Command+Shift+S',
    'Control+Alt+H',
    'F5',
    'Insert',
    'Shift+F12',
    'Command+Alt+Space'
  ])
    assert.ok(isValidShortcut(good), good)
  for (const bad of ['S', 'Command+C', 'Shift+A', 'Command+Command+A', 'Command+Shift', '', null])
    assert.ok(!isValidShortcut(bad), String(bad))
})

test('saved choices are applied; missing or damaged ones fall to the default', () => {
  const { shortcuts, keys } = setup()
  shortcuts.load({ capture: 'Command+Alt+P', toggle: 'quebrado' })
  assert.deepEqual(keys(), [
    'Command+Alt+P',
    DEFAULT_SHORTCUTS.toggle,
    DEFAULT_SHORTCUTS.collect,
    'Insert'
  ])
  // Removed by the owner is a choice too.
  const second = setup()
  second.shortcuts.load({ capture: '', collect: '', focus: '' })
  assert.deepEqual(second.keys(), [DEFAULT_SHORTCUTS.toggle])
})

test('a change replaces the old keys, and a refused one keeps them', () => {
  const { active, fired, shortcuts, keys } = setup(['Command+Shift+X'])
  shortcuts.load()
  assert.equal(shortcuts.set('toggle', 'Command+Alt+J'), '')
  active.get('Command+Alt+J')()
  assert.deepEqual(fired, ['toggle'])
  const before = keys()
  assert.match(shortcuts.set('toggle', 'Command+Shift+X'), /já usa esse atalho/)
  // The same keys written differently are still the same keys.
  assert.match(shortcuts.set('toggle', 'Shift+Command+S'), /já está em uso/)
  assert.deepEqual(keys(), before)
})

test('nothing fires while new keys are being typed', () => {
  const { shortcuts, keys } = setup()
  shortcuts.load()
  shortcuts.suspend(true)
  assert.deepEqual(keys(), [])
  assert.equal(shortcuts.set('capture', 'Command+Alt+P'), '')
  assert.deepEqual(keys(), [])
  shortcuts.suspend(false)
  assert.deepEqual(keys(), [
    'Command+Alt+P',
    DEFAULT_SHORTCUTS.toggle,
    DEFAULT_SHORTCUTS.collect,
    'Insert'
  ])
})

test('reads the pressed keys and shows them the way each system does', () => {
  // Option+H types another character on the Mac.
  const pressed = { key: '˙', code: 'KeyH', ctrlKey: true, altKey: true }
  assert.equal(acceleratorFromEvent(pressed), 'Control+Alt+H')
  assert.equal(acceleratorFromEvent({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), null)
  assert.equal(shortcutLabel('CommandOrControl+Shift+S', true), '⇧⌘S')
  assert.equal(shortcutLabel('CommandOrControl+Shift+S', false), 'Ctrl+Shift+S')
  assert.equal(shortcutLabel('', true), 'Nenhum')
})

test('the window takes the keyboard only when asked, and refuses it again afterwards', () => {
  const state = { focused: false, focusable: false, visible: true }
  let keeper = null
  const window = {
    isDestroyed: () => false,
    isVisible: () => state.visible,
    isFocused: () => state.focused,
    showInactive: () => (state.visible = true),
    setFocusable: (value) => (state.focusable = value),
    focus: () => (state.focused = state.focusable),
    blur: () => {
      state.focused = false
      keeper.onBlur()
    }
  }
  keeper = createFocusKeeper(() => window)
  assert.equal(keeper.toggle(), true)
  assert.deepEqual(state, { focused: true, focusable: true, visible: true })
  // Saving the settings while typing must not take the keyboard away.
  keeper.setEnabled(true)
  assert.equal(state.focused, true)
  assert.equal(keeper.toggle(), false)
  assert.deepEqual(state, { focused: false, focusable: false, visible: true })
  // Turned off, it behaves like any other window.
  keeper.setEnabled(false)
  window.focus()
  window.blur()
  assert.equal(state.focusable, true)
})
