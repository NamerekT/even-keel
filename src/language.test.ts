import { expect, it } from 'vitest'
import { promptLanguageOf } from './language.js'

it("writes prompts in the project's own language, else in the shared one", () => {
  const config = { promptLanguage: 'en' as const, settings: { own: { promptLanguage: 'ru' as const } } }
  expect(promptLanguageOf(config, 'own')).toBe('ru')
  expect(promptLanguageOf(config, 'gone')).toBe('en')
  expect(promptLanguageOf(config)).toBe('en')
})
