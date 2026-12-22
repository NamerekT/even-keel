import { afterAll, vi } from 'vitest'
import { setAccountNames, setLanguage, setProjectLabels } from '../web/src/i18n/index.js'
import { keepDomPrototypes } from './dom-prototypes.js'

const restorePrototypes = keepDomPrototypes()

// A file of the shared project hands its worker to the next file (docs/chain/e2e.md, "The unit suite's speed"): what it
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
