import { describe, expect, it } from 'vitest'
import { shortcutOf } from './shortcut.js'

describe('shortcutOf', () => {
  const all = { key: 'a', code: 'KeyA', primary: true }

  it("holds the main modifier of the browser's machine, whatever the person sits at", () => {
    expect(shortcutOf(all, 'linux')).toEqual({ modifiers: 2 })
    expect(shortcutOf(all, 'win32')).toEqual({ modifiers: 2 })
    expect(shortcutOf(all, 'darwin')).toEqual({ modifiers: 4, commands: ['selectAll'] })
  })

  it('names the command of a Mac by the place of the key, not by its letter', () => {
    expect(shortcutOf({ key: 'я', code: 'KeyZ', primary: true, mods: 8 }, 'darwin')).toEqual({ modifiers: 12, commands: ['redo'] })
  })

  it('leaves a key without the main modifier as it was pressed', () => {
    expect(shortcutOf({ key: 'a', code: 'KeyA', mods: 1 }, 'darwin')).toEqual({ modifiers: 1 })
    expect(shortcutOf({ key: 'k', code: 'KeyK', primary: true }, 'darwin')).toEqual({ modifiers: 4 })
  })
})
