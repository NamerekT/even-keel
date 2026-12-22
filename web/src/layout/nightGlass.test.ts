import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('./nightSky.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const glass = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /backdrop-filter:\s*blur/.test(body!)).map(([, selector]) => selector!.trim())

describe('the night header glass', () => {
  it('blurs behind the anchor of the work block, not the block: a filter there makes it clip its own queue panel', () => {
    expect(glass.join(',\n')).toContain('.header--night .work-anchor')
    expect(glass.join(',\n')).toContain('.header--night .hblock:not(.work-block)')
    expect(glass.join(',\n')).not.toMatch(/\.hblock\s*(,|$)/m)
  })
})
