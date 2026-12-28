/**
 * A mock of a screen out of the page's real components, as one HTML with a bar of switches (docs/web/mocks.md):
 *
 *   npm run mock -- <file.tsx> [--out <file.html>] [--check] [--usual a:b,…] [--worst a:b,…] [--still a,…]
 *
 * It goes to `.temp/mock/<name>.html`. `--check` walks every position of the switches and exits with 1 when something breaks.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildMock } from './mock-build.ts'
import { checkMock, type CheckReport } from './mock-check.ts'
import { launch } from './shot-browser.ts'
import { ROOT } from './shot-step.ts'

const shown = (path: string): string => relative(ROOT, path).replaceAll('\\', '/')
const seconds = (since: number): string => `${((Date.now() - since) / 1000).toFixed(1)} s`

function print({ found, shots, checked, of }: CheckReport): void {
  for (const { path, position } of shots) console.log(`${shown(path)}: ${position}`)
  console.log(`${checked} of ${of} positions${checked < of ? ' (every pair of switches, not every mix)' : ''}`)
  for (const { what, where } of found) console.log(`- ${what}\n    ${where.length === 1 ? where[0] : `${where.length} positions, first: ${where[0]}`}`)
  if (found.length === 0) console.log('nothing broken')
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' }, check: { type: 'boolean' }, usual: { type: 'string' }, worst: { type: 'string' }, still: { type: 'string' } },
  })
  const file = resolve(positionals[0] ?? '')
  if (positionals.length !== 1 || !/\.tsx$/.test(file)) throw new Error('npm run mock -- <file.tsx> [--out <file.html>] [--check]')
  if (!existsSync(file)) throw new Error(`no such file: ${file}`)
  if (relative(ROOT, file).startsWith('..')) throw new Error(`the mock's file has to be inside the checkout, in .temp/mock/: ${file}`)

  const out = resolve(values.out ?? join(ROOT, '.temp/mock', `${basename(file, '.tsx')}.html`))
  const started = Date.now()
  const { html, replaced } = await buildMock(file)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, html)
  console.log(`${shown(out)}  ${Math.round(html.length / 1024)} KB, ${seconds(started)}${replaced.length > 0 ? `, replaced: ${replaced.join(', ')}` : ''}`)
  if (values.check !== true) return 0

  const browser = await launch()
  try {
    const report = await checkMock(browser, out, { usual: values.usual, worst: values.worst, still: values.still?.split(',') })
    print(report)
    return report.found.length > 0 ? 1 : 0
  } finally {
    await browser.close()
  }
}

main().then((code) => process.exit(code), (error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(2)
})
