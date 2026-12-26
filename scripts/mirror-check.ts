/**
 * Finds where the mirror of a live tab lies (BTN-2482, `docs/browser/mirror.md`): opens a site in a tab of the session's
 * browser, presses, types and scrolls through its mirror as a person does, and after each step compares what the page
 * shows with what the mirror shows, element by element.
 *
 *   npm run mirror-check -- [name | url ...] [--steps 12] [--jobs 4] [--out .temp/mirror-check]
 *
 * A name is a site of `SITES`, a page of `mirror-check-pages.ts`, `own` (all of those, and the runs of
 * `mirror-check-scroll.ts`, alone as `scroll`) or `sites`; none — `own`. The report
 * is printed, and kept as `report.json` beside the pictures: on the left the page, on the right the mirror.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { site } from '../src/browser/engine.fixture.js'
import { DEFAULT_RISKY, isRisky } from '../src/browser/risky.js'
import { causes, gridOf, keyOf as differenceOf, lasting, type Found, type Look } from './mirror-check-compare.js'
import type { Target } from './mirror-check-facts.js'
import { PAGES } from './mirror-check-pages.js'
import { scrollRuns } from './mirror-check-scroll.js'
import { Sides } from './mirror-check-side.js'

const SITES: Record<string, string> = {
  github: 'https://github.com/microsoft/vscode',
  wikipedia: 'https://en.wikipedia.org/wiki/Lighthouse',
  shop: 'https://www.ikea.com/us/en/cat/table-lamps-10732/',
  map: 'https://www.openstreetmap.org/#map=13/52.5200/13.4050',
  table: 'https://www.ag-grid.com/example/',
  editor: 'https://tiptap.dev/docs/examples/basics/default-text-editor',
  video: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
  forum: 'https://meta.discourse.org/',
  cookies: 'https://www.theguardian.com/international',
  components: 'https://shoelace.style/components/dropdown',
  feed: 'https://news.ycombinator.com/',
  docs: 'https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/dialog',
}

/** Between the two looks of one step: what is not there in both is on its way. */
const PAUSE_MS = 700
/** A menu or a tip opens under a still pointer this late. */
const HOVER_MS = 300
const LIMIT_MS = 30_000
/** Long enough for the frame's own check after a press, and the one after its redraw. */
const CHECK_MS = 6_000
/** What `mirror-verify.ts` logs. */
const CHECK_LINE = /the mirror (differs|still differs)|the redraw helped/
/** So many differences of one step are told. */
const MOST = 8

const { values, positionals } = parseArgs({ allowPositionals: true, options: { steps: { type: 'string', default: '12' }, jobs: { type: 'string', default: '4' }, check: { type: 'boolean', default: false }, out: { type: 'string', default: '.temp/mirror-check' } } })
const steps = Number(values.steps)
const out = resolve(values.out)
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const LATE = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#467"/></svg>'
const own = await site({
  ...Object.fromEntries(Object.entries(PAGES).map(([name, html]) => [`/${name}`, html])),
  '/late.svg': (_req, res) => void setTimeout(() => res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(LATE), 400),
})
const names = positionals.length === 0 ? ['own'] : positionals
const chosen = names.filter((each) => each !== 'scroll').flatMap((each): Array<[string, string]> => {
  if (each === 'own') return Object.keys(PAGES).map((name) => [name, `${own.origin}/${name}`])
  if (each === 'sites') return Object.entries(SITES)
  const url = SITES[each] ?? (each in PAGES ? `${own.origin}/${each}` : each)
  return [[each in SITES || each in PAGES ? each : new URL(url).host, url]]
})

const all: Found[] = []
/** What a check of the grid and the top layer alone would cost and find. */
const timings: Array<{ site: string; step: string; items: number; page: number; mirror: number; grid: [number, number]; other: number; hidden: number }> = []
let looks = 0
let early = 0
const standing = new WeakMap<Sides, Set<string>>()

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const inTime = <T>(work: Promise<T>): Promise<T> => Promise.race([work, pause(LIMIT_MS).then(() => { throw new Error('no answer') })])

async function compared(sides: Sides, name: string, step: string): Promise<void> {
  await sides.settled()
  if (sides.gaveUp) throw new Error('the mirror gave up: a person sees the picture')
  const first = await inTime(sides.look())
  await pause(PAUSE_MS)
  const second = await inTime(sides.look())
  if (first === undefined || second === undefined) throw new Error('the page or its mirror gives no answer')
  const number = ++looks
  for (const look of [first, second] satisfies Look[]) {
    const { page, mirror } = look
    timings.push({ site: name, step, items: page.items.length, page: page.took[0] + page.took[1], mirror: mirror.took[0] + mirror.took[1], grid: [page.took[1], mirror.took[1]], ...gridOf(look) })
  }
  // A page that drew something between the looks is looked at once more: it was not still yet.
  let diffs = lasting(first, second)
  if (diffs.length > 0) {
    await pause(PAUSE_MS)
    const third = await inTime(sides.look())
    const kept = third === undefined ? [] : lasting(second, third)
    if (kept.length === 0) early++
    diffs = kept
  }
  // One that stays is told of at the step it came with.
  const stayed = standing.get(sides) ?? new Set()
  standing.set(sides, new Set(diffs.map(differenceOf)))
  diffs = diffs.filter((each) => !stayed.has(differenceOf(each)))
  if (diffs.length === 0) return
  const shot = `${name.replace(/[^\w-]/g, '_')}-${String(number).padStart(3, '0')}.png`
  await sides.shot(diffs, join(out, shot)).catch((error: Error) => console.log(`${name}: no picture: ${error.message.split('\n')[0]}`))
  // The first in the page's order is most often the reason of the rest.
  if (diffs.length > MOST) console.log(`${name} | ${step} | ${diffs.length} differences, the first ${MOST} are told`)
  for (const each of diffs.slice(0, MOST)) {
    const diff = await sides.explained(each).catch(() => each)
    all.push({ site: name, step, diff, shot })
    console.log(`${name} | ${step} | ${diff.kind} ${diff.name}${diff.inside.length > 0 ? ` in ${diff.inside.join(' in ')}` : ''} | page: ${diff.page} | mirror: ${diff.mirror} | ${shot}`)
  }
}

const RANK = ['opens', 'unfolds', 'switches', 'field', 'button']
const isSafe = ({ label }: Target) => !isRisky(label, DEFAULT_RISKY)
const keyOf = ({ name, label, kind }: Target) => `${kind} ${kind === 'field' ? name.replace(/ ".*/, '') : name} ${label}`

async function press(sides: Sides, name: string, target: Target, seen: Set<string>, url: string, depth: number): Promise<number> {
  const { mouse, keyboard } = sides.host
  const what = `${target.kind === 'field' ? 'type into' : 'press'} ${target.name}`
  await mouse.move(target.x, target.y)
  await pause(HOVER_MS)
  if (target.kind === 'opens' && depth === 0) await compared(sides, name, `hover ${target.name}`)
  const before = new Set((await sides.targets()).map(keyOf))
  await mouse.click(target.x, target.y)
  let done = 1
  if (target.kind === 'field') await keyboard.type('lamp', { delay: 30 })
  if (values.check) await pause(CHECK_MS)
  await compared(sides, name, what)
  if (depth < 1 && sides.page.url() === url) {
    const inside = (await sides.targets()).filter((each) => !before.has(keyOf(each)) && !seen.has(keyOf(each)) && isSafe(each)).slice(0, 2)
    for (const each of inside) {
      seen.add(keyOf(each))
      if (!(await sides.targets()).some(({ id }) => id === each.id)) continue
      done += await press(sides, name, each, seen, url, depth + 1)
    }
  }
  return done
}

async function explore(sides: Sides, name: string, url: string): Promise<void> {
  await sides.open(url)
  await compared(sides, name, 'open')
  const start = sides.page.url()
  const isOwn = name in PAGES
  // A site may answer with a check of a human or a refusal: no difference then says nothing.
  if (!isOwn) await sides.shot([], join(out, `${name.replace(/[^\w-]/g, '_')}-open.png`)).catch(() => {})
  const seen = new Set<string>()
  const { mouse, keyboard } = sides.host
  let left = steps
  while (left > 0) {
    const targets = (await sides.targets()).filter((each) => isSafe(each) && !seen.has(keyOf(each))).sort((one, other) => RANK.indexOf(one.kind) - RANK.indexOf(other.kind))
    // Not one kind of them alone: the first of each, then the next.
    const target = targets.find(({ kind }) => ![...seen].slice(-1).some((last) => last.startsWith(`${kind} `))) ?? targets[0]
    if (target === undefined) break
    seen.add(keyOf(target))
    left -= await press(sides, name, target, seen, start, 0)
    if (sides.page.url() !== start) {
      await sides.open(url)
      continue
    }
    // Own pages keep what each press did, for the next one to come on top of it.
    await keyboard.press('Escape')
    await mouse.move(2, 2)
    if (!isOwn) await compared(sides, name, `Escape after ${target.name}`)
  }
  for (const each of (await sides.scrolled()).slice(0, 2)) {
    await mouse.move(each.x, each.y)
    await mouse.wheel(0, 300)
    await compared(sides, name, `scroll ${each.name}`)
  }
  await mouse.move(640, 500)
  for (const far of [700, 2_000, 6_000]) {
    if (!(await sides.scrolls())) break
    await mouse.wheel(0, far)
    await compared(sides, name, `scroll the page by ${far}`)
  }
}

const checked: string[] = []
const failures: string[] = []
const waiting = [...chosen]
/** One pair of browsers after another page of the list, beside the other pairs. */
async function work(job: number): Promise<void> {
  let sides: Sides | undefined
  let current = ''
  try {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const [name, url] = next
      const began = Date.now()
      const had = all.length
      try {
        sides ??= await Sides.start(join(out, `browser-${job}`), (line) => {
          if (!values.check || !CHECK_LINE.test(line)) return
          checked.push(line)
          console.log(`${current} | check | ${line}`)
        })
        current = name
        await explore(sides, name, url)
      } catch (error) {
        failures.push(`${name}: ${(error as Error).message.split('\n')[0]}`)
        // What one site broke is not left to the next.
        await sides?.close().catch(() => {})
        sides = undefined
      }
      console.log(`— ${name}: ${all.slice(had).filter(({ site }) => site === name).length} differences, ${Math.round((Date.now() - began) / 1000)} s`)
    }
  } finally {
    await sides?.close().catch(() => {})
  }
}
await Promise.all(Array.from({ length: Math.min(Number(values.jobs), chosen.length) }, (_, job) => work(job)))
await own.close()

const scrolls = names.some((each) => each === 'own' || each === 'scroll') ? await scrollRuns(join(out, 'browser-scroll')).catch((error: Error) => [`not finished: ${error.message.split('\n')[0]}`]) : []
for (const each of scrolls) console.log(`scroll | ${each}`)

const found = causes(all)
writeFileSync(join(out, 'report.json'), JSON.stringify({ found, timings, failures, scrolls }, null, 1))
console.log(`\n${found.length} causes, ${all.length} differences in ${looks} looks; ${early} more were gone at the third look`)
for (const { kind, what, mirror, found: list } of found) console.log(`${String(list.length).padStart(4)} × ${kind} ${what}${mirror ? ` (${mirror})` : ''} — ${[...new Set(list.map((each) => each.site))].join(', ')}; ${list[0]!.shot ?? ''}`)
for (const each of failures) console.log(`not finished: ${each}`)
if (names.some((each) => each === 'own' || each === 'scroll')) console.log(`the runs with a scroll: ${scrolls.length === 0 ? 'nothing wrong' : `${scrolls.length} wrong`}`)
if (values.check) console.log(`the check after a press said ${checked.length} lines, ${checked.filter((each) => each.includes('still differs')).length} of them of a mirror the redraw did not help`)
const largest = timings.toSorted((one, other) => other.items - one.items)[0]
if (largest !== undefined) console.log(`the largest view: ${largest.site}, ${largest.items} elements, ${Math.round(largest.page)} ms in the page, ${Math.round(largest.mirror)} ms in the mirror`)
process.exit(0)
