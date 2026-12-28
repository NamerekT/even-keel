import { afterAll, vi } from 'vitest'

// Not a literal in `import()`: vitest would tie every test to every translation, and `npm run test:changed` would run
// the whole suite for one new phrase (docs/tests.md, "The tests of a change").
const translations = '../web/src/i18n/index.ts'
const { setAccountNames, setLanguage, setProjectLabels } = await import(/* @vite-ignore */ translations) as typeof import('../web/src/i18n/index.js')

// A file of the shared project hands its worker to the next file (docs/tests.md, "The unit suite's speed"): what it
// stubbed, faked or switched and forgot to put back goes back here, after its own hooks. Vitest itself restores only spies.
afterAll(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  // The page's language and names are module state: a file that switched to Russian turned its neighbours' texts Russian.
  setLanguage('en')
  setProjectLabels({})
  setAccountNames({})
})
