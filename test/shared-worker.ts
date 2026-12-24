import { afterAll, vi } from 'vitest'
import { keepDomPrototypes } from './dom-prototypes.js'

// Not a literal in `import()`: vitest would tie every test to every translation, and `npm run test:changed` would run
// the whole suite for one new phrase (docs/tests.md, "The tests of a change").
const translations = '../web/src/i18n/index.ts'
const { setAccountNames, setLanguage, setProjectLabels } = await import(/* @vite-ignore */ translations) as typeof import('../web/src/i18n/index.js')

const restorePrototypes = keepDomPrototypes()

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
  // `Object.defineProperty` on the page's objects is no stub for vitest: happy-dom's own clipboard is a getter of the
  // prototype, so an own property here is always one a test file left.
  if (typeof navigator !== 'undefined') Reflect.deleteProperty(navigator, 'clipboard')
  restorePrototypes()
  // The document outlives the file: a dialog left in it is the first one the next file's `querySelector` finds.
  if (typeof document !== 'undefined') document.body.replaceChildren()
})
