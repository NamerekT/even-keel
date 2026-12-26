import { describe, expect, it } from 'vitest'
import { comboText, defaultHotkeys, hotkeyBindingsOf, parseCombo, PROJECT_ACTIONS, resolvedHotkeys } from './hotkeys.js'

describe('parseCombo', () => {
  it('reads modifiers in their order and one key', () => {
    expect(parseCombo('Mod+Enter')).toEqual({ modifiers: ['Mod'], key: 'Enter' })
    expect(parseCombo('Mod+Alt+Shift+K')).toEqual({ modifiers: ['Mod', 'Alt', 'Shift'], key: 'K' })
    expect(parseCombo('F5')).toEqual({ modifiers: [], key: 'F5' })
  })

  it('refuses a modifier out of order or twice, an unknown key, no key', () => {
    expect(parseCombo('Shift+Mod+K')).toBeNull()
    expect(parseCombo('Mod+Mod+K')).toBeNull()
    expect(parseCombo('Mod+Unknown')).toBeNull()
    expect(parseCombo('Mod+')).toBeNull()
    expect(parseCombo('Mod')).toBeNull()
    expect(parseCombo('F13')).toBeNull()
  })

  it('writes back what it read', () => {
    expect(comboText(parseCombo('Mod+Shift+ArrowUp')!)).toBe('Mod+Shift+ArrowUp')
  })
})

describe('hotkeyBindingsOf', () => {
  it('takes known actions with valid combinations', () => {
    expect(hotkeyBindingsOf({ chainRun: 'Mod+Shift+Enter' })).toEqual({ chainRun: 'Mod+Shift+Enter' })
    expect(hotkeyBindingsOf({ chatTask: 'Alt+B' })).toEqual({ chatTask: 'Alt+B' })
    expect(hotkeyBindingsOf({})).toEqual({})
  })

  it('refuses an unknown action, a broken combination or not an object', () => {
    expect(hotkeyBindingsOf({ other: 'Mod+K' })).toBeNull()
    expect(hotkeyBindingsOf({ chainRun: 'Enter+Mod' })).toBeNull()
    expect(hotkeyBindingsOf({ chainRun: 5 })).toBeNull()
    expect(hotkeyBindingsOf(['Mod+K'])).toBeNull()
    expect(hotkeyBindingsOf(null)).toBeNull()
  })
})

it('a browser without its own layout gets the defaults', () => {
  expect(resolvedHotkeys(undefined, false)).toMatchObject({ chainRun: 'Mod+Enter', chatTask: 'Mod+B', chatPanel: 'Mod+Alt+B', dictate: 'Mod+M', search: 'Mod+Period' })
  expect(resolvedHotkeys({ chainRun: 'F9' }, false)).toEqual({ ...defaultHotkeys(false), chainRun: 'F9' })
})

it('the projects are opened by Alt with their place, no project by Alt+0', () => {
  const layout = defaultHotkeys(false)
  expect(PROJECT_ACTIONS.map((action) => layout[action])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((place) => `Alt+${place}`))
  expect(layout.noProject).toBe('Alt+0')
})

it('the microphone is on Control on a Mac too, where Cmd+M folds the window', () => {
  expect(resolvedHotkeys(undefined, true)).toEqual({ ...defaultHotkeys(false), dictate: 'Ctrl+M' })
  expect(resolvedHotkeys({ dictate: 'Mod+K' }, true).dictate).toBe('Mod+K')
})
