import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AREAS, changedE2e, e2eLine } from './changed-e2e.js'

const sources = new Map([
  ['src/e2e/tabs.test.ts', "import { Harness } from './service.fixture.js'\nimport { Elsewhere } from './elsewhere.fixture.js'\nvi.spyOn(packages, 'tabDownload'); fetch(`${base()}/api/tab/asset?k=1`)"],
  ['src/e2e/chats.test.ts', "import { Harness } from './service.fixture.js'\nanswer('chats/send', { sessionId })"],
  ['src/e2e/mail.test.ts', "import { Harness } from './service.fixture.js'\nsessionId"],
  ['src/e2e/push.test.ts', "import { Harness } from './service.fixture.js'\nsessionId"],
  ['src/e2e/demo.test.ts', "import { Harness } from './service.fixture.js'\nsessionId; 'chain.unknownModel'"],
])
const named = (removed: string, ...changed: string[]) => changedE2e(changed, removed, sources)

describe('the e2e scenarios of a diff', () => {
  it('names a scenario by a name the diff changes or removes', () => {
    expect(named('-  async tabDownload(tab: TabTarget): Promise<void> {\n', 'src/packages/service.ts')).toEqual(['src/e2e/tabs.test.ts'])
  })

  it('names it by an address, with or without /api/, and by a message code', () => {
    expect(named("-const ASSET = '/api/tab/asset'\n", 'src/a.ts')).toEqual(['src/e2e/tabs.test.ts'])
    expect(named("-  'tab/asset': ['self'],\n-  'chats/send': ['self'],\n-  fail('chain.unknownModel')\n", 'src/a.ts'))
      .toEqual(['src/e2e/chats.test.ts', 'src/e2e/demo.test.ts', 'src/e2e/tabs.test.ts'])
  })

  it('takes no notice of added lines, file headers and names most scenarios have', () => {
    expect(named("--- a/src/tabDownload.ts\n+  tabDownload()\n-  const sessionId = 1\n", 'src/a.ts')).toEqual([])
  })

  it('names the scenarios of the folder of changed code, not of its unit tests', () => {
    expect(named('', 'src/chats/pool.ts')).toEqual(['src/e2e/chats.test.ts'])
    expect(named('', 'src/chats/pool.test.ts', 'src/chats/pool.fixture.ts', 'docs/chats.md')).toEqual([])
  })

  it('names a changed scenario and those that import a changed fixture', () => {
    expect(named('', 'src/e2e/mail.test.ts', 'src/e2e/elsewhere.fixture.ts')).toEqual(['src/e2e/mail.test.ts', 'src/e2e/tabs.test.ts'])
  })

  it('is one line: the command, the whole suite or that nothing matches', () => {
    expect(e2eLine(['src/e2e/chats.test.ts', 'src/e2e/mail.test.ts'], 5)).toBe('e2e of the changed area, not run: npm run test:e2e -- src/e2e/chats.test.ts src/e2e/mail.test.ts')
    expect(e2eLine(['a', 'b'], 2)).toBe('e2e of the changed area, not run: npm run test:e2e')
    expect(e2eLine([], 5)).toBe('e2e: no scenario matches this diff')
  })

  it('maps folders only to scenarios and folders that exist', () => {
    const scenarios = readdirSync(new URL('../src/e2e/', import.meta.url))
    for (const [path, names] of AREAS) {
      expect(() => readdirSync(new URL(`../${path.replace(/[^/]*\.ts$/, '')}`, import.meta.url)), path).not.toThrow()
      for (const name of names) expect(scenarios).toContain(`${name}.test.ts`)
    }
  })
})
