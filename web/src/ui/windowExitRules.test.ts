import { describe, expect, it } from 'vitest'
import { importantAnimations, missingWindowExits } from './windowExitRules.js'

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
