// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { thingsOver } from './cover.js'

afterEach(() => void (document.body.innerHTML = ''))

/** A tab's place in the page or in a window, beside a list that may stand over it. */
function over(rail: string, inWindow = false): number {
  document.body.innerHTML = `<div class="rail-edge"></div><nav class="${rail}"></nav><dialog open><div id="inside"></div></dialog><div id="outside"></div>`
  const dialog = document.querySelector('dialog')!
  if (!inWindow) dialog.remove()
  const place = inWindow ? dialog.firstElementChild! : document.getElementById('outside')!
  return thingsOver(place, inWindow ? dialog : null).filter(({ passes }) => passes).length
}

describe('the rail over a tab of the app', () => {
  it('counts once it has slid out, with the edge that brings it', () => {
    expect(over('rail rail--loose')).toBe(2)
  })

  it('counts its edge alone while it is away', () => {
    expect(over('rail rail--loose rail--away')).toBe(1)
  })

  it('is left out under the window of a chat, which lies over it', () => {
    expect(over('rail rail--loose', true)).toBe(0)
  })
})
