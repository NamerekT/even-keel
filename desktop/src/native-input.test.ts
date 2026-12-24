import { describe, expect, it } from 'vitest'
import { takesOver } from '../../src/browser/live.js'
import { extensionsOf, inputOfKey, inputOfMouse, OwnMouse, type NativeKey } from './native-input.js'

describe("the agent's own mouse", () => {
  it('is told from the person\'s by what was just sent, each event once', () => {
    const mouse = new OwnMouse()
    const press = { type: 'mousePressed', x: 60.4, y: 20.5 }
    mouse.sent(press)
    expect(mouse.takes({ type: 'mouseDown', x: 200, y: 20 })).toBe(false)
    expect(mouse.takes({ type: 'mouseUp', x: 60, y: 20 })).toBe(false)
    expect(mouse.takes({ type: 'mouseDown', x: 60, y: 21 })).toBe(true)
    expect(mouse.takes({ type: 'mouseDown', x: 60, y: 21 })).toBe(false)
  })

  it('leaves the person their press at the place of one that is over', () => {
    const mouse = new OwnMouse()
    const press = { type: 'mousePressed', x: 60, y: 20 }
    mouse.sent(press)
    mouse.done(press)
    expect(mouse.takes({ type: 'mouseDown', x: 60, y: 20 })).toBe(false)
  })
})

describe('the input of the person', () => {
  const key = (more: Partial<NativeKey>): NativeKey => ({ type: 'keyDown', key: 'a', code: 'KeyA', isAutoRepeat: false, control: false, meta: false, alt: false, shift: false, ...more })

  it('takes the tab over with a press and not with a move', () => {
    expect(takesOver(inputOfMouse({ type: 'mouseDown', x: 1, y: 2, button: 'right' })!)).toBe(true)
    expect(inputOfMouse({ type: 'mouseDown', x: 1, y: 2, button: 'right' })).toMatchObject({ kind: 'mouse', type: 'down', button: 'right' })
    expect(inputOfMouse({ type: 'mouseMove', x: 1, y: 2 })).toBeNull()
  })

  it('tells a typed letter from a command, by the main key of the system', () => {
    expect(inputOfKey(key({}), false)).toMatchObject({ kind: 'key', type: 'down', text: 'a' })
    expect(inputOfKey(key({ key: 'c', control: true }), false)).toEqual({ kind: 'key', type: 'down', key: 'c', code: 'KeyA', keyCode: 0, primary: true })
    expect(inputOfKey(key({ key: 'c', meta: true }), true)).toMatchObject({ primary: true })
    expect(inputOfKey(key({ key: 'Enter', type: 'keyUp' }), false)).not.toHaveProperty('text')
  })
})

describe('extensionsOf', () => {
  it('names the endings only when the field takes nothing else', () => {
    expect(extensionsOf('.PNG, .jpg')).toEqual(['png', 'jpg'])
    expect(extensionsOf('.png,image/*')).toEqual([])
    expect(extensionsOf('')).toEqual([])
  })
})
