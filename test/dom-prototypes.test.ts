// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { keepDomPrototypes } from './dom-prototypes.js'

const own = (prototype: object, name: string) => Object.getOwnPropertyDescriptor(prototype, name)

let restore = () => {}
afterEach(() => restore())

describe('keepDomPrototypes', () => {
  it('removes what was added to a prototype, so a property of its parent shows again', () => {
    restore = keepDomPrototypes()
    Object.defineProperty(HTMLDivElement.prototype, 'offsetHeight', { configurable: true, get: () => 34 })
    HTMLDivElement.prototype.animate = (() => null) as never
    restore()
    expect(own(HTMLDivElement.prototype, 'offsetHeight')).toBeUndefined()
    expect(own(HTMLDivElement.prototype, 'animate')).toBeUndefined()
  })

  it('puts back what was replaced or deleted', () => {
    const height = own(HTMLElement.prototype, 'offsetHeight')
    const rect = own(Element.prototype, 'getBoundingClientRect')
    expect(height).toBeDefined()
    expect(rect).toBeDefined()
    restore = keepDomPrototypes()
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 34 })
    Reflect.deleteProperty(Element.prototype, 'getBoundingClientRect')
    restore()
    expect(own(HTMLElement.prototype, 'offsetHeight')).toEqual(height)
    expect(own(Element.prototype, 'getBoundingClientRect')).toEqual(rect)
  })
})
