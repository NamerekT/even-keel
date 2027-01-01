import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asks } from './asks.js'
import type { ConsentAnswer, ConsentCard } from './consents.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { BIG, bytes, CHUNK, grown, hashOf } from './files.fixture.js'
import { casesOf } from './grid.js'
import { Browsers, type BrowsersDeps, type Caller } from './host.js'
import { DROP_ASK, type FilesState, type TabChannel } from './live.js'
import { covers, siteOf } from './sites.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const TASK: Caller = { project: 'p1', task: 'ABC-1' }

const FIELDS = `<title>Fields</title><form id="form"><input type="file" id="one" name="one"></form><label for="one">Label</label><input type="file" id="many" multiple accept="image/*,.pdf" style="position:fixed;left:0;top:200px;width:300px;height:40px">
  <input type="file" id="folder" webkitdirectory><input type="file" id="off" disabled>
  <button id="ask" onclick="const f = document.createElement('input'); f.type = 'file'; f.oncancel = () => (out.textContent = 'cancelled'); f.onchange = () => show(f); f.click()">Choose</button>
  <button id="plain">Plain</button><button id="send" onclick="send()">Send</button><p id="out">nothing</p>
  <script>
    const show = (f) => (out.textContent = 'has ' + [...f.files].map((each) => each.name + ':' + each.size).join(' '))
    for (const id of ['one', 'many']) document.getElementById(id).onchange = (e) => show(e.target)
    const send = () => fetch('/take', { method: 'POST', body: new FormData(form) }).then((r) => r.text()).then((text) => (out.textContent = 'sent ' + text))
  </script>`
const LINKS = `<title>Links</title><a id="same" href="/file?name=report.txt">Report</a><br><a id="up" href="/file?name=x">Up</a><br><a id="blank" target="_blank" href="/file?name=blank.txt">Blank</a><br>
  <a id="climbs" download="../../x">Climbs</a><br><a id="big" href="/big">Big</a><br><a id="endless" href="/endless">Endless</a>
  <script>climbs.href = URL.createObjectURL(new Blob(['climbed']))</script>`

/** A body of the same bytes as `bytes(BIG)`, and a console line of 20 MB. */
const RAW = `<title>Raw</title><button id="send" onclick="send()">Send</button><button id="log" onclick="console.log('x'.repeat(20 << 20))">Log</button><p id="out">nothing</p>
  <script>
    const body = new Uint8Array(${BIG})
    for (let at = 0; at < body.length; at += ${CHUNK}) {
      body.fill(at / ${CHUNK}, at, at + ${CHUNK})
      new DataView(body.buffer).setUint32(at, at / ${CHUNK}, true)
    }
    const send = () => fetch('/hash', { method: 'POST', body: new Blob([body]) }).then((r) => r.text()).then((text) => (out.textContent = 'sent ' + text))
  </script>`

const EXPECTED = await hashOf(bytes(BIG))

/** The file of a form with nothing else in it, without the form's lines around it. */
async function* fileOfForm(req: IncomingMessage): AsyncGenerator<Buffer> {
  const boundary = /boundary=(\S+)/.exec(req.headers['content-type']!)![1]!
  let left = Number(req.headers['content-length']) - `\r\n--${boundary}--\r\n`.length
  let head: Buffer | undefined = Buffer.alloc(0)
  for await (const chunk of req as AsyncIterable<Buffer>) {
    let piece = chunk.subarray(0, Math.max(left, 0))
    left -= chunk.length
    if (head !== undefined) {
      head = Buffer.concat([head, piece])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) continue
      piece = head.subarray(end + 4)
      head = undefined
    }
    yield piece
  }
}

describe.skipIf(engine === undefined)('the files of a tab', { timeout: 60_000 }, () => {
  let own: Site
  let foreign: Site
  let dir: string
  let folder: string
  let unattended: boolean
  let asks: Asks
  let browsers: Browsers
  let channel: TabChannel | undefined

  const make = (more: Partial<BrowsersDeps> = {}) =>
    new Browsers({
      ...ALL_FREE,
      addresses: { placeOf: async (url, { own: sites }) => (siteOf(url) === siteOf(foreign.origin) && !covers(sites, url) ? 'foreign' : 'free') },
      unattended: () => unattended,
      asks: () => asks,
      folder: () => folder,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: () => {},
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
      ...more,
    })
  const again = async (more: Partial<BrowsersDeps>) => {
    await browsers.close()
    browsers = make(more)
  }
  const act = async (...steps: unknown[]) => (await browsers.act(TASK, 'main', stepsOf(steps))).text
  const attach = (on: string, ...files: string[]) => act({ do: 'attach', on, files })
  const card = async (): Promise<ConsentCard> => {
    await vi.waitFor(() => expect(browsers.consents.cards()).toHaveLength(1), 10_000)
    return browsers.consents.cards()[0]!
  }
  const answer = async (said: ConsentAnswer): Promise<ConsentCard> => {
    const asked = await card()
    browsers.consents.answer(asked.id, said)
    return asked
  }
  const openForeign = async () => {
    const opened = browsers.open(TASK, 'main', `${foreign.origin}/fields`)
    await answer('once')
    await opened
  }
  /** The tab as a person watches it; `ask()` — what the page asks for now. */
  const watched = async () => {
    const states: FilesState[] = []
    channel = await browsers.watch(TASK, 'main', { frame: async () => {}, files: (state) => void states.push(state), page: () => {}, ended: () => {} })
    const ask = async () => {
      await vi.waitFor(() => expect(states.at(-1)?.ask).toBeTruthy(), 5_000)
      return states.at(-1)!.ask!
    }
    return { states, ask, channel }
  }
  const downloads = () => join(folder, '.temp', 'downloads')

  beforeAll(async () => {
    const named = (req: IncomingMessage, res: ServerResponse) => {
      const name = new URL(req.url!, 'http://localhost').searchParams.get('name')!
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` }).end('content')
    }
    const pages: Parameters<typeof site>[0] = {
      '/': '<title>Start</title>',
      '/fields': FIELDS,
      '/links': LINKS,
      '/file': named,
      '/raw': RAW,
      '/hash': (req, res) => void hashOf(req).then((hash) => res.end(hash)),
      '/take': (req, res) => void hashOf(fileOfForm(req)).then((hash) => res.end(hash)),
      '/big': (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="big.bin"', 'content-length': BIG })
        Readable.from(bytes(BIG)).pipe(res)
      },
      // No length is told, so only what has come says that it is too large.
      '/endless': (_req, res) => {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="endless.bin"' })
        const timer = setInterval(() => res.write(Buffer.alloc(CHUNK)), 5)
        res.once('close', () => clearInterval(timer))
      },
    }
    own = await site(pages)
    foreign = await site(pages)
  })
  afterAll(() => Promise.all([own.close(), foreign.close()]))
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-files-'))
    folder = join(dir, 'session')
    mkdirSync(folder)
    writeFileSync(join(folder, 'a.txt'), 'aaa')
    writeFileSync(join(folder, 'b.txt'), 'bb')
    unattended = false
    asks = { open: true, press: true, send: true, file: true }
    channel = undefined
    browsers = make()
  })
  afterEach(async () => {
    channel?.close()
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  describe('from the session', () => {
    it.each([['#one'], ['text=Label'], ['#ask']])('gives a file to %s', async (on) => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const text = await attach(on, 'a.txt')
      expect(text).toContain('attached a.txt')
      expect(text).toContain('has a.txt:3')
      // The choice the press opened is answered: the agent is not told of it.
      expect(text).not.toContain('the page asks for a file')
    })

    it('gives several files only where the page takes them', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      expect(await attach('#many', 'a.txt', join(folder, 'b.txt'))).toContain('has a.txt:3 b.txt:2')
      expect(await attach('#one', 'a.txt', 'b.txt')).toContain('takes one file')
    })

    it.each([['#folder', 'a whole folder'], ['#off', 'not enabled'], ['#plain', 'it is no file field']])('says why %s takes none', async (on, why) => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      expect(await attach(on, 'a.txt')).toContain(why)
    })

    it('refuses a file outside the folder before the first step, also behind a link', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      writeFileSync(join(dir, 'secret.txt'), 'x')
      symlinkSync(dir, join(folder, 'out'), 'junction')
      for (const file of ['../secret.txt', 'out/secret.txt', join(dir, 'secret.txt')]) await expect(act({ do: 'click', on: '#ask' }, { do: 'attach', on: '#one', files: [file] })).rejects.toThrow('outside')
      expect(await browsers.look(TASK, 'main', {})).toContain('nothing')
    })

    it('gives 30 MB whole and holds little of it', async () => {
      const path = join(folder, 'big.bin')
      writeFileSync(path, Buffer.concat([...bytes(BIG)]))
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const growth = await grown(async () => void (await act({ do: 'attach', on: '#one', files: ['big.bin'] }, { do: 'click', on: '#send' }, { do: 'wait', text: `sent ${EXPECTED}` })))
      expect(await browsers.look(TASK, 'main', { find: 'sent' })).toContain(EXPECTED)
      expect(growth).toBeLessThan(BIG / 2)
    })

    it('sends the raw body of a page whole and holds little of it', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/raw`)
      const growth = await grown(async () => void (await act({ do: 'click', on: '#send' }, { do: 'wait', text: `sent ${EXPECTED}` })))
      expect(await browsers.look(TASK, 'main', { find: 'sent' })).toContain(EXPECTED)
      expect(growth).toBeLessThan(BIG / 2)
    })

    it('ends only the browser on a message that is too long, and the next call starts another', async () => {
      const lines: string[] = []
      await again({ messageLimit: 10 * 1024 * 1024, log: (line) => void lines.push(line) })
      await browsers.open(TASK, 'main', `${own.origin}/raw`)
      await act({ do: 'click', on: '#log' }).catch(() => {})
      await vi.waitFor(() => expect(lines.join('\n')).toContain('it stopped by itself'), 10_000)
      expect(lines.join('\n')).toContain('a message longer than 10 MB')
      expect(await browsers.open(TASK, 'main', `${own.origin}/raw`)).toContain('Raw')
    })

    it('gives a foreign site a file only with a yes, asked each time', async () => {
      await openForeign()
      const given = attach('#one', 'a.txt')
      expect(await answer('once')).toMatchObject({ kind: 'file', files: ['a.txt'], site: siteOf(foreign.origin) })
      expect(await given).toContain('has a.txt:3')
      const refused = attach('#one', 'b.txt')
      await answer('deny')
      expect(await refused).toContain('the person declined giving b.txt')
      expect(await browsers.look(TASK, 'main', {})).toContain('has a.txt:3')
    })

    it('gives a foreign site a file at once with the question about files off, unattended too, and what it then sends goes', async () => {
      await openForeign()
      asks = { ...asks, file: false }
      unattended = true
      expect(await attach('#one', 'a.txt')).toContain('has a.txt:3')
      expect(browsers.consents.cards()).toEqual([])
    })

    it('gives a foreign site nothing while the chain runs without a person', async () => {
      await openForeign()
      unattended = true
      expect(await attach('#one', 'a.txt')).toContain("needs a person's yes, and the chain runs unattended")
      expect(await browsers.look(TASK, 'main', {})).toContain('nothing')
    })

    it('gives a file to a page of a grid', async () => {
      const steps = stepsOf([{ do: 'attach', on: '#one', files: ['a.txt'] }, { do: 'wait', text: 'has a.txt:3', ms: 2_000 }])
      expect((await browsers.grid(TASK, { url: `${own.origin}/fields`, cases: casesOf([{}]), steps })).text).toContain('no errors')
    })
  })

  describe('from a person', () => {
    const upload = (to: TabChannel, ask: string, name: string, body: Buffer) => to.upload({ ask, name, size: body.length }, Readable.from([body]))

    it('tells who watches of the choice, and answers it with their file', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { states, ask, channel: to } = await watched()
      expect(states).toEqual([{ ask: null }])
      expect(await act({ do: 'click', on: '#ask' })).toContain('the page asks for a file')
      const asked = await ask()
      expect(asked).toMatchObject({ multiple: false, accept: '' })
      const file = await upload(to, asked.id, '../../from phone.txt', Buffer.from('hello'))
      await to.choose(asked.id, [file])
      await vi.waitFor(async () => expect(await browsers.look(TASK, 'main', { find: 'has' })).toMatch(/has \S*from phone\.txt:5/))
      expect(states.at(-1)!.ask).toBeNull()
      await expect(to.choose(asked.id, [file])).rejects.toMatchObject({ notice: { code: 'browser.choiceGone' } })
    })

    it('drops their files on the site at the place they were dropped at', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { channel: to } = await watched()
      const ask = `${DROP_ASK}1`
      const ids = [await upload(to, ask, 'from phone.txt', Buffer.from('hello')), await upload(to, ask, 'two.txt', Buffer.from('to'))]
      // The field for many files, where it stands on the page.
      await to.choose(ask, ids, { x: 20, y: 220 })
      // What the person did is told once, with whichever answer comes first.
      let said = ''
      await vi.waitFor(async () => expect((said += await browsers.look(TASK, 'main', { find: 'has' }))).toMatch(/has from phone\.txt:5 two\.txt:2/), 5_000)
      expect(said).toContain('dropped 2 files on the page')
      await expect(to.choose(ask, ids, { x: 20, y: 220 })).rejects.toMatchObject({ notice: { code: 'browser.dropGone' } })
    })

    it('drops nothing on a page that changed while the file was on its way', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { channel: to } = await watched()
      const ask = `${DROP_ASK}2`
      const ids = [await upload(to, ask, 'a.txt', Buffer.from('x'))]
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      await expect(to.choose(ask, ids, { x: 20, y: 40 })).rejects.toMatchObject({ notice: { code: 'browser.dropGone' } })
    })

    it('cancels the choice, and the page hears of it', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { states, ask, channel: to } = await watched()
      await act({ do: 'click', on: '#ask' })
      await to.choose((await ask()).id, [])
      expect(await browsers.look(TASK, 'main', {})).toContain('cancelled')
      expect(states.at(-1)!.ask).toBeNull()
    })

    it('takes what the field takes: many files of a field for many, one of the others', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { states, ask, channel: to } = await watched()
      await act({ do: 'click', on: '#many' })
      const many = await ask()
      expect(many).toMatchObject({ multiple: true, accept: 'image/*,.pdf' })
      await to.choose(many.id, [await upload(to, many.id, 'x.txt', Buffer.from('x')), await upload(to, many.id, 'x.txt', Buffer.from('xy'))])
      await vi.waitFor(async () => expect(await browsers.look(TASK, 'main', {})).toContain('has x.txt:1 x.txt:2'))
      await act({ do: 'click', on: '#one' })
      await vi.waitFor(() => expect(states.at(-1)!.ask).toMatchObject({ multiple: false }))
      const one = states.at(-1)!.ask!
      const ids = [await upload(to, one.id, 'x', Buffer.from('x')), await upload(to, one.id, 'y', Buffer.from('y'))]
      await expect(to.choose(one.id, ids)).rejects.toMatchObject({ notice: { code: 'browser.oneFile' } })
    })

    it('forgets the choice with its page, and keeps no file of a closed tab', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { states, ask, channel: to } = await watched()
      await act({ do: 'click', on: '#one' })
      const { id } = await ask()
      await upload(to, id, 'x.txt', Buffer.from('x'))
      const staged = join(dir, 'files', 'p1', 'uploads')
      expect(readdirSync(staged)).toHaveLength(1)
      await browsers.open(TASK, 'main', `${own.origin}/`)
      expect(states.at(-1)!.ask).toBeNull()
      await expect(upload(to, id, 'x.txt', Buffer.from('x'))).rejects.toMatchObject({ notice: { code: 'browser.choiceGone' } })
      await browsers.closeTab(TASK, 'main')
      await vi.waitFor(() => expect(readdirSync(staged)).toEqual([]))
    })

    it('refuses more than it takes and what is not whole', async () => {
      await again({ fileLimit: 10 })
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { ask, channel: to } = await watched()
      await act({ do: 'click', on: '#many' })
      const { id } = await ask()
      await expect(upload(to, id, 'x', Buffer.alloc(11))).rejects.toMatchObject({ notice: { code: 'browser.filesTooLarge' } })
      for (const size of [4, 6]) await expect(to.upload({ ask: id, name: 'x', size }, Readable.from([Buffer.alloc(5)]))).rejects.toMatchObject({ notice: { code: 'browser.uploadBroken' } })
      await upload(to, id, 'x', Buffer.alloc(6))
      await expect(upload(to, id, 'y', Buffer.alloc(5))).rejects.toMatchObject({ notice: { code: 'browser.filesTooLarge' } })
    })

    it('carries 30 MB whole and holds little of it', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/fields`)
      const { ask, channel: to } = await watched()
      await act({ do: 'click', on: '#one' })
      const { id } = await ask()
      const growth = await grown(async () => to.choose(id, [await to.upload({ ask: id, name: 'big.bin', size: BIG }, Readable.from(bytes(BIG)))]))
      await act({ do: 'click', on: '#send' }, { do: 'wait', text: `sent ${EXPECTED}` })
      expect(await browsers.look(TASK, 'main', { find: 'sent' })).toContain(EXPECTED)
      expect(growth).toBeLessThan(BIG / 2)
    })
  })

  describe('a page of the session', () => {
    const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const target = { ...TASK, name: '' }
    beforeEach(() => {
      const report = join(folder, 'report')
      mkdirSync(report)
      writeFileSync(join(report, 'x.png'), PIXEL)
      writeFileSync(join(report, 'my report.html'), '<title>Report</title><img src="x.png" onload="out.textContent = `picture ${this.naturalWidth}`"><p id="out">none</p><a href="other.html">Other</a><script>fetch("../a.txt").then((r) => (above.textContent = `above ${r.status}`))</script><p id="above"></p>')
      writeFileSync(join(report, 'other.html'), '<title>Other</title><h1>Other</h1>')
    })

    it('opens for the agent with the picture beside it, and nothing above its folder', async () => {
      const text = await browsers.openFile(TASK, 'main', 'report/my report.html')
      expect(text).toContain('"Report"')
      const shown = await act({ do: 'wait', text: 'picture 1' }, { do: 'wait', text: 'above 404' })
      expect(shown).not.toContain('was not found')
      expect(await act({ do: 'click', on: 'text=Other' })).toContain('heading "Other"')
      for (const [file, why] of [['../x.html', 'outside'], ['none.html', 'there is no file'], ['a.txt', 'is no page']]) await expect(browsers.openFile(TASK, 'main', file!)).rejects.toThrow(why)
    })

    it('opens for the person in a tab named by the file, the same one again', async () => {
      expect(await browsers.show(target, 'report/my report.html')).toBe('my-report')
      expect(await browsers.show(target, join(folder, 'report', 'my report.html'))).toBe('my-report')
      expect(await browsers.show(target, 'report/other.html')).toBe('other')
      expect(await browsers.list(TASK)).toHaveLength(2)
      for (const [file, code] of [['../x.html', 'browser.fileOutside'], ['none.html', 'browser.noFile'], ['a.txt', 'browser.notPage']]) await expect(browsers.show(target, file!)).rejects.toMatchObject({ notice: { code } })
    })

    it('knows which files the session could open and shows in no tab (BTN-2574)', async () => {
      const mine = join(folder, 'report', 'my report.html')
      const files = async (...named: string[]) => (await browsers.unshown(TASK, named)).map(({ file }) => file)
      const [page] = await browsers.unshown(TASK, [mine])
      expect(page).toMatchObject({ file: 'report/my report.html', path: realpathSync(mine) })
      expect(await files(mine, 'report/my report.html', 'report/other.html')).toEqual(['report/my report.html', 'report/other.html'])
      expect(await files('../x.html', 'none.html', 'a.txt')).toEqual([])
      await browsers.openFile(TASK, 'main', 'report/my report.html')
      expect(await files(mine, 'report/other.html')).toEqual(['report/other.html'])
      expect((await browsers.unshown({ project: 'p1', task: 'ABC-2' }, [mine])).map(({ file }) => file)).toEqual(['report/my report.html'])
      await browsers.closeTab(TASK, 'main')
      expect(await files(mine)).toEqual(['report/my report.html'])
    })

    it('names no file while there is no browser on the machine', async () => {
      await again({ engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => undefined, close: async () => {} } })
      expect(await browsers.unshown(TASK, ['report/other.html'])).toEqual([])
    })

    it('says by a code that there is no browser, and brings none', async () => {
      const ready = vi.fn(async () => engine!)
      await again({ engine: { ready, want: () => {}, problem: () => undefined, installed: () => undefined, close: async () => {} } })
      await expect(browsers.show(target, 'report/other.html')).rejects.toMatchObject({ notice: { code: 'browser.noEngine' } })
      expect(ready).not.toHaveBeenCalled()
    })
  })

  describe('to the session', () => {
    it('saves a file into .temp of the session, over nothing', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      expect(await act({ do: 'click', on: '#same' })).toContain("downloaded .temp/downloads/report.txt in the session's folder, 7 bytes")
      writeFileSync(join(downloads(), 'report.txt'), 'edited')
      const second = await act({ do: 'click', on: '#same' })
      const name = /downloads\/(.+) in the/.exec(second)![1]!
      expect(name).not.toBe('report.txt')
      expect(readFileSync(join(downloads(), 'report.txt'), 'utf8')).toBe('edited')
      expect(readFileSync(join(downloads(), name), 'utf8')).toBe('content')
      expect(readFileSync(join(downloads(), '.gitignore'), 'utf8')).toBe('*\n')
    })

    it('keeps a name that climbs inside', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      expect(await act({ do: 'click', on: '#climbs' })).toContain('downloaded .temp/downloads/')
      const saved = readdirSync(downloads()).filter((name) => name !== '.gitignore')
      expect(saved).toHaveLength(1)
      expect(readFileSync(join(downloads(), saved[0]!), 'utf8')).toBe('climbed')
      expect(existsSync(join(folder, 'x'))).toBe(false)
    })

    it('takes an address that is a file, and the page before it stays', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      expect(await browsers.open(TASK, 'main', `${own.origin}/file?name=direct.txt`)).toContain('downloaded .temp/downloads/direct.txt')
      expect(await browsers.list(TASK)).toEqual([`main: ${own.origin}/links "Links"`])
    })

    it('takes the file of a link that opens a tab of its own', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      expect(await act({ do: 'click', on: '#blank' })).toContain('downloaded .temp/downloads/blank.txt')
      expect(readFileSync(join(downloads(), 'blank.txt'), 'utf8')).toBe('content')
    })

    it('saves nothing through a .temp that leads out of the folder', async () => {
      const outside = join(dir, 'outside')
      mkdirSync(outside)
      symlinkSync(outside, join(folder, '.temp'), 'junction')
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      expect(await act({ do: 'click', on: '#same' })).toContain('"report.txt" was not downloaded: it could not be written')
      expect(readdirSync(outside)).toEqual([])
    })

    it.each(['#big', '#endless'])('stops a file over the limit: %s', async (on) => {
      await again({ fileLimit: 1024 * 1024 })
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      expect(await act({ do: 'click', on })).toMatch(/was not downloaded: it is larger than/)
      expect(browsers.downloads()).toMatchObject([{ state: 'tooLarge' }])
      expect(existsSync(downloads())).toBe(false)
      // The browser removes its own part of the file a moment after the cancel.
      await vi.waitFor(() => expect(readdirSync(join(dir, 'files', 'p1', 'downloads'))).toEqual([]), 5_000)
    })

    it('saves 30 MB whole and holds little of it, and gives it to the person', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      const growth = await grown(async () => {
        expect(await act({ do: 'click', on: '#big' })).toContain(`downloaded .temp/downloads/big.bin in the session's folder, ${BIG} bytes`)
      })
      expect(await hashOf(createReadStream(join(downloads(), 'big.bin')))).toBe(EXPECTED)
      // The site and the browser's host are one process here: what is on its way through the site counts too.
      expect(growth).toBeLessThan(BIG / 2)
      const [file] = browsers.downloads()
      expect(file).toMatchObject({ name: 'big.bin', size: BIG, state: 'ready' })
      const { path } = await browsers.download(TASK.project, TASK.task!, file!.id)
      expect(statSync(path).size).toBe(BIG)
      await expect(browsers.download(TASK.project, 'ABC-2', file!.id)).rejects.toMatchObject({ notice: { code: 'browser.fileGone' } })
      rmSync(path)
      expect(browsers.downloads()).toMatchObject([{ state: 'gone' }])
      await expect(browsers.download(TASK.project, TASK.task!, file!.id)).rejects.toMatchObject({ notice: { code: 'browser.fileGone' } })
    })
  })
})
