import { describe, expect, it } from 'vitest'
import { inputsOf, type TabInput } from '../../../src/browser/live.js'
import { clickCounter, keyMeaning, typedInputs, wheelPixels } from './liveInput.js'

const press = (key: string, code: string, more: Partial<KeyboardEvent> & { graph?: boolean } = {}) => {
  const { graph = false, ...rest } = more
  return { key, code, keyCode: 65, location: 0, repeat: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, getModifierState: (name: string) => name === 'AltGraph' && graph, ...rest }
}
const sent = (meaning: ReturnType<typeof keyMeaning>) => (meaning.is === 'send' ? meaning.input : meaning)

describe('keyMeaning', () => {
  it('types a letter of any layout with its text', () => {
    expect(sent(keyMeaning(press('ж', 'Semicolon'), false))).toMatchObject({ key: 'ж', code: 'Semicolon', text: 'ж' })
    expect(sent(keyMeaning(press('Ж', 'Semicolon', { shiftKey: true }), false))).toMatchObject({ text: 'Ж', mods: 8 })
    expect(sent(keyMeaning(press('Enter', 'Enter'), false))).toMatchObject({ text: '\r' })
    expect(sent(keyMeaning(press('ArrowLeft', 'ArrowLeft'), false))).not.toHaveProperty('text')
  })

  it('types what AltGr and Option give, and does not take them for a shortcut', () => {
    expect(sent(keyMeaning(press('@', 'KeyQ', { ctrlKey: true, altKey: true, graph: true }), false))).toEqual({ kind: 'key', type: 'down', key: '@', code: 'KeyQ', keyCode: 65, text: '@' })
    expect(sent(keyMeaning(press('∂', 'KeyD', { altKey: true }), true))).toEqual({ kind: 'key', type: 'down', key: '∂', code: 'KeyD', keyCode: 65, text: '∂' })
  })

  it('names the main modifier of either system the same, without its key', () => {
    const [windows, mac] = [keyMeaning(press('a', 'KeyA', { ctrlKey: true }), false), keyMeaning(press('a', 'KeyA', { metaKey: true }), true)]
    expect(windows).toEqual(mac)
    expect(sent(windows)).toEqual({ kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, primary: true })
    expect([keyMeaning(press('Control', 'ControlLeft', { ctrlKey: true }), false).is, keyMeaning(press('Meta', 'MetaLeft', { metaKey: true }), true).is]).toEqual(['none', 'none'])
    // Ctrl on a Mac is a key of its own.
    expect(sent(keyMeaning(press('a', 'KeyA', { ctrlKey: true }), true))).toEqual({ kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, mods: 2 })
  })

  it('leaves a paste and a composition to the field, and copies beside the page', () => {
    expect(keyMeaning(press('м', 'KeyV', { ctrlKey: true }), false).is).toBe('field')
    expect(keyMeaning(press('V', 'KeyV', { ctrlKey: true, shiftKey: true }), false).is).toBe('field')
    expect(keyMeaning(press('Insert', 'Insert', { shiftKey: true }), false).is).toBe('field')
    expect(keyMeaning(press('a', 'KeyA', { isComposing: true }), false).is).toBe('field')
    expect(keyMeaning(press('Unidentified', '', { keyCode: 229 }), false).is).toBe('field')
    expect(keyMeaning(press('с', 'KeyC', { ctrlKey: true }), false)).toMatchObject({ is: 'send', also: 'copy' })
    expect(keyMeaning(press('c', 'KeyC'), false)).not.toHaveProperty('also')
  })

  it('reloads and goes back in the tab, not in Even Keel, and leaves by Shift+Escape alone', () => {
    expect(keyMeaning(press('F5', 'F5'), false)).toEqual({ is: 'go', to: 'reload' })
    expect(keyMeaning(press('к', 'KeyR', { ctrlKey: true }), false)).toEqual({ is: 'go', to: 'reload' })
    expect(keyMeaning(press('ArrowLeft', 'ArrowLeft', { altKey: true }), false)).toEqual({ is: 'go', to: 'back' })
    expect(keyMeaning(press('Escape', 'Escape', { shiftKey: true }), false).is).toBe('leave')
    expect(keyMeaning(press('Escape', 'Escape'), false).is).toBe('send')
  })
})

describe('typedInputs', () => {
  const said = (inputs: TabInput[]) => inputs.flatMap((each) => (each.kind === 'text' ? [`text ${each.text.length}`] : each.kind === 'key' && each.type === 'down' ? [each.key] : []))

  it('types what a phone added and erases what it took back', () => {
    expect(said(typedInputs('  ', '  hi'))).toEqual(['h', 'i'])
    expect(said(typedInputs('  ', ' '))).toEqual(['Backspace'])
    expect(said(typedInputs('  пирвет', '  привет'))).toEqual(['Backspace', 'Backspace', 'Backspace', 'Backspace', 'Backspace', 'р', 'и', 'в', 'е', 'т'])
    expect(said(typedInputs('  a', '  a\nb'))).toEqual(['Enter', 'b'])
    expect(said(typedInputs('  ', '  👍'))).toEqual(['👍'])
  })

  it('sends a long text whole, and all of it is input the hub takes', () => {
    const inputs = typedInputs('', 'слово '.repeat(20))
    expect(said(inputs)).toEqual(['text 120'])
    const mixed = typedInputs('old', 'new\n👍')
    expect(inputsOf(mixed)).toEqual(mixed)
  })
})

describe('the mouse', () => {
  it('counts presses in a row at one place', () => {
    const count = clickCounter()
    const at = (time: number, x = 10, button = 0) => count({ x, y: 10, button, time })
    expect([at(0), at(200), at(400), at(600), at(2_000), at(2_100, 40), at(2_200, 40, 2)]).toEqual([1, 2, 3, 1, 1, 1, 1])
  })

  it('turns a wheel of lines and of pages into pixels', () => {
    expect(wheelPixels({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 600)).toEqual({ dx: 0, dy: 120 })
    expect(wheelPixels({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 600)).toEqual({ dx: 0, dy: 600 })
    expect(wheelPixels({ deltaX: 1.5, deltaY: -7, deltaMode: 0 }, 600)).toEqual({ dx: 1.5, dy: -7 })
  })
})
