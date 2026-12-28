import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchEngine, testEngine } from '../src/browser/engine.fixture.js'
import { buildMock } from './mock-build.js'
import { checkMock } from './mock-check.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SAMPLE = join(ROOT, 'web/mock/sample.tsx')
const engine = testEngine()
const dir = mkdtempSync(join(tmpdir(), 'even-keel-mock-'))

function replace(over: string, path: string, change: (text: string) => string): void {
  const target = join(dir, over, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, change(readFileSync(join(ROOT, 'web/src', path), 'utf8')))
}

async function written(name: string, over = 'none'): Promise<{ path: string; replaced: string[] }> {
  const { html, replaced } = await buildMock(SAMPLE, join(dir, over))
  const path = join(dir, `${name}.html`)
  writeFileSync(path, html)
  return { path, replaced }
}

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('a replacement of a page file', { timeout: 60_000 }, () => {
  it('names a file that replaces nothing', async () => {
    mkdirSync(join(dir, 'typo/ui'), { recursive: true })
    writeFileSync(join(dir, 'typo/ui/Selekt.tsx'), 'export {}')
    await expect(buildMock(SAMPLE, join(dir, 'typo'))).rejects.toThrow('ui/Selekt.tsx')
  })

  it('names a file the mock never reaches', async () => {
    replace('unused', 'main.tsx', (text) => text)
    await expect(buildMock(SAMPLE, join(dir, 'unused'))).rejects.toThrow('main.tsx')
  })
})

describe.skipIf(engine === undefined)('the sample mock in a browser', { timeout: 120_000 }, () => {
  let browser: Browser
  beforeAll(async () => { browser = await launchEngine(engine!) })
  afterAll(() => browser?.close())

  async function open(path: string): Promise<{ page: Page; asked: string[]; screen: ReturnType<Page['frameLocator']>; pick: (name: string) => Promise<void> }> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    const asked: string[] = []
    page.on('request', (request) => { if (!/^(data|blob|about):/.test(request.url())) asked.push(request.url()) })
    page.on('pageerror', (error) => asked.push(String(error)))
    await page.goto(pathToFileURL(path).href)
    await page.locator('#bar button').first().waitFor()
    return { page, asked, screen: page.frameLocator('#screen'), pick: (name) => page.locator(`[data-pick="${name}"]`).click() }
  }

  it('is one file whose switches and controls work as on the page', async () => {
    const { path } = await written('plain')
    const { page, asked, screen, pick } = await open(path)
    const theme = () => screen.locator(':root').getAttribute('data-theme')

    expect(await theme()).toBe('dark')
    await pick('theme:light')
    await expect.poll(theme).toBe('light')

    await pick('copies:none')
    await screen.getByText('No copies yet').waitFor()

    const select = screen.getByRole('combobox', { name: 'Keep' })
    await select.click()
    await screen.getByRole('option', { name: '30 copies' }).click()
    await expect.poll(() => select.textContent()).toContain('30 copies')

    // At a phone's width the finger's rules hold too: the options are a sheet from the bottom.
    await pick('width:390')
    await select.click()
    await screen.locator('dialog[open]').waitFor()

    expect(asked).toEqual([pathToFileURL(path).href])
    await page.close()
  })

  it('a pressed link of the page leads nowhere outside the mock', async () => {
    const { path } = await written('links')
    const { page, screen } = await open(path)
    await screen.getByRole('link', { name: 'How copies work' }).click()
    await screen.getByText('Every night').waitFor()
    expect(page.context().pages().filter((each) => each.url().startsWith('http'))).toEqual([])
    await page.close()
  })

  it('shows a replaced component and stylesheet beside the page of today', async () => {
    replace('over', 'ui/blocks.tsx', (text) => text.replace(/(export function EmptyState[^]*?)\{children\}/, '$1Replaced'))
    replace('over', 'styles/base.css', (text) => `${text}\nbody { outline: 3px solid rgb(1, 2, 3) }\n`)
    const { path, replaced } = await written('over', 'over')
    expect(replaced.sort()).toEqual(['styles/base.css', 'ui/blocks.tsx'])

    const { page, screen, pick } = await open(path)
    const outline = () => screen.locator('body').evaluate((body) => getComputedStyle(body).outlineColor)
    await pick('copies:none')
    await screen.getByText('Replaced').waitFor()
    expect(await outline()).toBe('rgb(1, 2, 3)')
    await pick('look:today')
    await screen.getByText('No copies yet').waitFor()
    expect(await outline()).not.toBe('rgb(1, 2, 3)')
    await page.close()
  })

  it('the check walks every position and names what breaks', async () => {
    replace('bad', 'styles/base.css', (text) => `${text}\nh1 { white-space: nowrap; width: 20px }\n`)
    const { path } = await written('checked', 'bad')
    const { found, shots, checked, of } = await checkMock(browser, path, {})
    expect(checked).toBe(of)

    const [moves, rest] = [found.filter((each) => each.what.startsWith('moves')), found.filter((each) => !each.what.startsWith('moves'))]
    expect(rest).toHaveLength(1)
    expect(rest[0]!.what).toMatch(/^text sticks out of its box: h1.* "Backups"$/)
    expect(rest[0]!.where).toHaveLength(of)
    // The failure's band pushes the form down, at each width by its own height.
    expect(moves[0]!.what).toMatch(/^moves when "state" changes: button\.help .* and 3 more$/)

    expect(shots.map((each) => each.path)).toEqual([path.replace('.html', '-usual.png'), path.replace('.html', '-worst.png')])
    expect(shots.every((each) => existsSync(each.path))).toBe(true)
  })
})
