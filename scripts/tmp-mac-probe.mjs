// TEMPORARY (BTN-2689): how fast the engine draws on a Mac runner, and what a vitest run of it took. Removed before the merge.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { chromium } from 'playwright-core'

const say = (title, lines) => console.log(`::notice title=${title}::${lines.join('%0A').slice(0, 60000)}`)

if (process.argv[2] === 'report') {
  const file = process.argv[3]
  if (!existsSync(file)) say('report', [`no ${file}`])
  else {
    const run = JSON.parse(readFileSync(file, 'utf8'))
    const short = (name) => name.replace(/^.*\/(src|web|test|scripts)\//, '$1/')
    const took = run.testResults.map((each) => [short(each.name), Math.round((each.endTime - each.startTime) / 1000)]).sort((a, b) => b[1] - a[1])
    say('files', [`files ${run.testResults.length}, tests ${run.numTotalTests}, failed ${run.numFailedTests}, wall ${Math.round((Math.max(...run.testResults.map((each) => each.endTime)) - run.startTime) / 1000)} s`, ...took.slice(0, 25).map(([name, s]) => `${s} s ${name}`)])
    const tests = run.testResults.flatMap((each) => each.assertionResults.map((test) => ({ file: short(each.name), ...test })))
    say('failed', tests.filter((each) => each.status === 'failed').map((each) => `${each.file} | ${each.title} | ${Math.round(each.duration)} ms | ${each.failureMessages[0]?.split('\n')[0].slice(0, 160)}`))
    say('slow', tests.filter((each) => each.duration > 2000).sort((a, b) => b.duration - a.duration).slice(0, 60).map((each) => `${Math.round(each.duration)} ms ${each.status} ${each.file} | ${each.title}`))
  }
} else {
  const lines = [`cpus ${cpus().length} ${cpus()[0].model}, load ${loadavg().map((each) => each.toFixed(1))}`]
  for (const args of [[], ['--disable-gpu'], ['--use-angle=swiftshader']]) {
    const time = async (name, work) => {
      const at = performance.now()
      try {
        const value = await work()
        lines.push(`  ${name}: ${Math.round(performance.now() - at)} ms${typeof value === 'string' ? ` ${value}` : ''}`)
      } catch (error) {
        lines.push(`  ${name}: ${String(error).split('\n')[0]}`)
      }
    }
    lines.push(`args ${args.join(' ') || 'none'}`)
    let browser, page
    await time('launch', async () => void (browser = await chromium.launch({ channel: 'chromium', args })))
    await time('page', async () => {
      page = await browser.newPage()
      await page.setContent('<div style="height:5000px"><select><option>a</option><option>b</option></select><button>go</button></div>')
    })
    await time('60 frames', () => page.evaluate(() => new Promise((done) => { let n = 0; const next = () => (++n < 60 ? requestAnimationFrame(next) : done()); requestAnimationFrame(next) })))
    await time('10 clicks', async () => { for (let n = 0; n < 10; n++) await page.click('button') })
    await time('10 wheels', async () => { for (let n = 0; n < 10; n++) await page.mouse.wheel(0, 100) })
    await time('5 screenshots', async () => { for (let n = 0; n < 5; n++) await page.screenshot() })
    await time('renderer', () => page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl'); return gl ? String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)) : 'no webgl' }))
    await browser?.close()
  }
  lines.push(`load after ${loadavg().map((each) => each.toFixed(1))}`, ...execFileSync('ps', ['-A', '-r', '-o', '%cpu=,comm='], { encoding: 'utf8' }).split('\n').slice(0, 12))
  say('engine', lines)
}
