// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { fromLayerAbove } from './layers.js'

describe('a press or a key of a layer above (BTN-2027)', () => {
  it('belongs to an open dialog that does not hold the layer, not to the dialog the layer is in or the page', () => {
    document.body.innerHTML = `
      <div id="panel"><span id="in-panel"></span></div>
      <dialog id="chat" open><div id="ring"></div><span id="in-chat"></span></dialog>
      <dialog id="card" open><span id="in-card"></span></dialog>
      <dialog id="shut"><span id="in-shut"></span></dialog>`
    const at = (id: string) => document.getElementById(id)
    expect(fromLayerAbove(at('ring'), at('in-card'))).toBe(true)
    expect(fromLayerAbove(at('ring'), at('card'))).toBe(true)
    expect(fromLayerAbove(at('ring'), at('in-chat'))).toBe(false)
    expect(fromLayerAbove(at('panel'), at('in-chat'))).toBe(true)
    expect(fromLayerAbove(at('panel'), at('in-panel'))).toBe(false)
    expect(fromLayerAbove(at('panel'), at('in-shut'))).toBe(false)
    expect(fromLayerAbove(at('panel'), document)).toBe(false)
  })
})
