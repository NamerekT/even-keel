import { describe, expect, it } from 'vitest'
import { importantAnimations, lostAtExit, missingWindowExits } from './windowExitRules.js'

const window = 'dialog[data-window-leaving] { animation: window-out 150ms ease-in forwards !important; }'
const behind = 'dialog[data-window-leaving]::backdrop { animation: window-out-behind 150ms ease-in forwards !important; }'

describe('missingWindowExits', () => {
  it('takes a way out set with !important for the window and its backdrop', () => {
    expect(missingWindowExits(`${window}\n${behind}`)).toEqual([])
  })
  it('names what a rule of the place could beat: no !important, no rule, another animation, a comment', () => {
    expect(missingWindowExits(`${window.replace(' !important', '')}\n${behind}`)).toEqual(['dialog[data-window-leaving]'])
    expect(missingWindowExits(window)).toEqual(['dialog[data-window-leaving]::backdrop'])
    expect(missingWindowExits(`${window.replace('window-out', 'fade-in')}\n${behind}`)).toEqual(['dialog[data-window-leaving]'])
    expect(missingWindowExits(`/* ${window} */\n${behind}`)).toEqual(['dialog[data-window-leaving]'])
  })
})

describe('importantAnimations', () => {
  it('finds an animation set with !important, its longhands and a media query included', () => {
    const css = [
      '.a > * { animation: fade-in 1s !important; }',
      '@media (max-width: 700px) {',
      '.b { animation-name: none !important; }',
      '}',
    ].join('\n')
    expect(importantAnimations(css).map((spot) => spot.line)).toEqual([1, 3])
  })
  it('leaves alone an animation without it, another property with it and the way out itself', () => {
    expect(importantAnimations(`.a { animation: fade-in 1s; color: red !important; }\n${window}\n${behind}`)).toEqual([])
  })
})

describe('lostAtExit', () => {
  const found = (css: string) => lostAtExit(css).map((spot) => spot.text)
  it('names the layout a window has only while open, its own or a child\'s', () => {
    expect(found('.a[open] { display: grid; place-items: center; }')).toEqual(['.a[open]: place-items'])
    expect(found('@media (max-width: 760px) {\n.a[open]:not([data-moved]) { flex-direction: column; gap: 4px; }\n}')).toEqual([
      '.a[open]:not([data-moved]): flex-direction, gap',
    ])
    expect(found('.a[open] > .b, .c { padding: 4px; }')).toEqual(['.a[open] > .b, .c: padding'])
  })
  it('counts the display and the size of a child or a pseudo-element as lost: the way out sets the window\'s alone', () => {
    expect(found('.a[open] .b { display: flex; height: 100%; animation: in 1s; }')).toEqual(['.a[open] .b: display, height'])
    expect(found('.a[open]::backdrop { visibility: hidden; }')).toEqual(['.a[open]::backdrop: visibility'])
  })
  it('leaves what the way out carries over or sets itself', () => {
    expect(found('.a[open] { display: flex; animation: in 1s; animation-delay: 1s; transition: height 1s; visibility: visible; }')).toEqual([])
    expect(found('.a[open] { top: 0; bottom: auto; inset: 0; height: 100%; max-width: none; margin-block: 0; }')).toEqual([])
  })
  it('leaves alone a rule that only asks whether something is open, and a <details>', () => {
    expect(found('html:has(.a[open]) { overflow: hidden; }\n.a:not([open]) { gap: 0; }\ndetails.a[open] > summary { gap: 0; }')).toEqual([])
  })
})
