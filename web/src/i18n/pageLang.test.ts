// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { setLanguage } from './index.js'

afterEach(() => vi.restoreAllMocks())

it('writes the page language only when it changes: each write makes the browser restyle every element', () => {
  setLanguage('ru')
  const write = vi.spyOn(document.documentElement, 'lang', 'set')
  setLanguage('ru')
  expect(write).not.toHaveBeenCalled()
  setLanguage('en')
  expect(write).toHaveBeenCalledExactlyOnceWith('en')
})
