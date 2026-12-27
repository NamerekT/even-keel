/** Which `src/e2e/` scenarios a diff is to be checked by: `npm run test:changed` names them and runs none. */
import { posix } from 'node:path'

const ELSEWHERE = ['elsewhere', 'elsewhere-levels', 'elsewhere-main', 'elsewhere-pool', 'elsewhere-review', 'elsewhere-setup', 'elsewhere-tabs']

/** A path of the code and the scenarios of its area (docs/chain/e2e.md, "Which files to run"). */
export const AREAS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['src/chain/', ['chain', 'restarts', 'returns', 'turns', 'cleanup', 'plain', 'continuation-prompt', 'push', 'stops']],
  ['src/chats/', ['chats']],
  ['src/tracker/', ['labels', 'statuses', 'feeds', 'intake', 'builtin']],
  ['src/builtin/', ['builtin']],
  ['src/intake/', ['intake']],
  ['src/ci/', ['ci', 'ci-fix', 'ci-sessions', 'check']],
  ['src/review/', ['review', 'feedback', 'feedback-chain']],
  ['src/limits/', ['limits', 'accounts']],
  ['src/reports/', ['reports']],
  ['src/demo/', ['demo']],
  ['src/service/demo.ts', ['demo']],
  ['src/updates/', ['rebuild', 'follow-update', 'cut-update']],
  ['src/browser/', ['elsewhere-tabs']],
  ['src/link/', ELSEWHERE],
  ['src/machine/', ELSEWHERE],
]

/** A name found in more scenarios than this says nothing about the area: `sessionId` is in most of them. */
const RARE = 3
/** An address of the server, a compound name, a constant, or a quoted route or message code. */
const NAME = /\/api\/[\w/-]+|\b(?:[a-z]+[A-Z]\w*|[A-Z]+_[A-Z_]+|[A-Z][a-z]+[A-Z]\w*)\b|(?<=['"`])[a-z]+(?:[./][A-Za-z-]+)+(?=['"`?])/g
const SCENARIO = /^src\/e2e\/[^/]+\.test\.ts$/

const namesIn = (text: string): Set<string> => new Set((text.match(NAME) ?? []).map((name) => name.replace(/^\/api\//, '')))

/**
 * `changed` — every changed path, deleted ones too; `diff` — of the product code, whose removed lines are read;
 * `sources` — every scenario's text by its path.
 */
export function changedE2e(changed: readonly string[], diff: string, sources: ReadonlyMap<string, string>): string[] {
  const found = new Set<string>()
  const scenarios = [...sources].map(([path, source]) => ({ path, source, names: namesIn(source) }))

  const gone = namesIn(diff.split('\n').filter((line) => line.startsWith('-') && !line.startsWith('--- ')).join('\n'))
  for (const name of gone) {
    const having = scenarios.filter((each) => each.names.has(name))
    if (having.length <= RARE) for (const each of having) found.add(each.path)
  }

  for (const file of changed) {
    if (SCENARIO.test(file)) found.add(file)
    else if (file.startsWith('src/e2e/')) {
      const imported = `./${posix.basename(file, '.ts')}.js`
      for (const each of scenarios) if (each.source.includes(`'${imported}'`)) found.add(each.path)
    } else if (!/\.(test|fixture)\.tsx?$/.test(file)) {
      const names = AREAS.filter(([path]) => file.startsWith(path)).flatMap(([, names]) => names)
      for (const name of names) found.add(`src/e2e/${name}.test.ts`)
    }
  }

  return [...found].filter((path) => sources.has(path)).sort()
}

/** The last line of `test:changed`; `total` — how many scenarios there are. */
export function e2eLine(named: readonly string[], total: number): string {
  if (named.length === 0) return 'e2e: no scenario matches this diff'
  return `e2e of the changed area, not run: npm run test:e2e${named.length === total ? '' : ` -- ${named.join(' ')}`}`
}
