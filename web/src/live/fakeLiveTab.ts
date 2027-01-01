import type { FilesState, OpenTab, PagePicker, PageState, TabCursor, TabInput } from '../../../src/browser/live.js'
import type { Box, PlaceMark, PlaceSpot, TabPlace } from '../../../src/browser/place.js'
import { NoticeError, notice, type Notice } from '../../../src/notice/notice.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { shownAddress, tabWays } from '../pages/liveTabs.js'
import { fakeDownloads } from './fakeDownloads.js'
import { withEnglishContent } from './fakeEnglish.js'
import { fakeSignIns } from './fakeSignIns.js'
import type { TabWatch, TabWatchOptions } from './tab.js'

const OPEN_MS = 400
const STEP_MS = 2_500
/** After this quiet the person no longer drives, as in the service. */
const QUIET_MS = 2_500
const INSTALL_MS = 8_000
const SITE = 'http://localhost:4761'

const DELIVERY = ['Самовывоз', 'Почта', 'Сегодня вечером', 'Завтра утром', 'Завтра днём', 'В выходные']

const EMPTY: PageState = { url: 'about:blank', title: '', label: null, back: false, forward: false, loading: false, driver: null, waits: false, cursor: null, selection: '', failed: null, picker: null, under: null, spots: [], tabs: [] }
const SHOP: PageState = { ...EMPTY, url: `${SITE}/cart`, title: 'Корзина — Магазин', back: true }
/** The tab the HTML file of `fakeShare` opens in. */
const REPORT = 'report'
const REPORT_PAGE: PageState = { ...EMPTY, url: 'http://0f3a9c.localhost:4790/report.html', title: 'Отчёт' }

/** The most tabs of a session, as in the service. */
const TABS_EACH = 8
const tabOf = (name: string, opener: OpenTab['opener'], path: string): OpenTab => ({ id: crypto.randomUUID(), name, opener, label: null, url: `${SITE}/${path}` })
const FULL = notice('browser.popupFull', { limit: TABS_EACH })
/** The tabs of a session whose page opens new ones (BTN-2390), by the mode. */
const TABS: Record<string, () => OpenTab[]> = {
  popups: () => [tabOf('main', null, 'cart')],
  popupFull: () => [tabOf('main', null, 'cart'), tabOf('docs', null, 'guide'), ...Array.from({ length: TABS_EACH - 2 }, (_, index) => tabOf(`popup-${index + 1}`, null, `order/${index + 1}`))],
}

/** The left edge of what `paint` draws, and the width of its field. */
const sideOf = (width: number): number => Math.max(16, width * 0.06)
const fieldOf = (width: number) => ({ x: sideOf(width), width: Math.min(260, width - sideOf(width) * 2) })

/** The page's field with its list or calendar open; `fakeWatch` puts the box where `paint` draws the field. */
function pickerOf(type: 'select' | 'date'): PagePicker {
  const list = type === 'select'
  return {
    id: `pick-${type}`,
    type,
    name: list ? 'Доставка' : 'Дата доставки',
    box: { x: 48, y: 374, width: 260, height: 38 },
    value: list ? '1' : '2026-12-24',
    options: list ? DELIVERY.map((label, index) => ({ value: String(index), label, group: index < 2 ? null : 'Курьер', off: index === 4 })) : [],
    min: list ? '' : '2026-12-23',
    max: '',
    step: '',
  }
}

const CITIES: [string, string][] = [['Берлин', 'Германия'], ['Берн', 'Швейцария'], ['Берген', 'Норвегия'], ['Париж', 'Франция'], ['Прага', 'Чехия']]

/** The suggestions of the page's field for what is typed in it, as the machine filters them. */
function suggestionsOf(typed: string): PagePicker | null {
  const options = CITIES.filter((city) => city.join(' ').toLowerCase().includes(typed.toLowerCase())).map(([value, note]) => ({ value, label: value, note, group: null, off: false }))
  return options.length === 0 || (options.length === 1 && options[0]!.value === typed) ? null : { ...pickerOf('select'), type: 'datalist', id: 'pick-suggest', name: 'Город', value: '', options }
}

/** The states of a live tab (BTN-2221) for `?panel=`: what the page tells once it is watched. */
const PAGES: Record<string, Partial<PageState>> = {
  live: { driver: 'agent' },
  sound: { driver: 'agent', audible: true },
  fromApp: {},
  start: {},
  idle: {},
  person: { driver: 'person' },
  waits: { driver: 'person', waits: true },
  lost: {},
  restarting: {},
  ask: {},
  saved: {},
  savedMany: {},
  savedAway: {},
  sites: {},
  sitesMany: {},
  sitesEmpty: {},
  sitesAway: {},
  selected: { driver: 'person', selection: 'Лампа настольная' },
  badAddress: { url: `${SITE}/cart`, failed: notice('browser.addressFailed', { address: 'localhost:9999' }) },
  list: { driver: 'person', picker: pickerOf('select') },
  date: { driver: 'person', picker: pickerOf('date') },
  suggest: { driver: 'person', picker: suggestionsOf('') },
  empty: EMPTY,
  popups: {},
  popupFull: { failed: FULL },
  inexact: { inexact: `${SITE}/cart` },
  // A site anybody can open, so both lines offer the person's own browser too.
  captcha: { wall: 'captcha', url: 'https://shop.example.com/cart' },
  blocked: { wall: 'blocked', url: 'https://shop.example.com/cart' },
  noPlace: {},
}
const OVER: Record<string, Notice> = {
  closed: notice('browser.tabClosed', { name: 'main' }),
  crashed: notice('browser.tabCrashed', { name: 'main' }),
  inApp: notice('browser.inApp', { name: 'main' }),
  noEngine: notice('browser.noEngine', {}),
  engineOffline: notice('browser.noEngine', {}, { cause: notice('browser.offline', {}) }),
  html: notice('browser.noEngine', {}),
  htmlOffline: notice('browser.noEngine', {}, { cause: notice('browser.offline', {}) }),
  htmlLibraries: notice('browser.noEngine', {}, { cause: notice('browser.noLibraries', { library: 'libnss3.so', command: 'sudo npx playwright-core install-deps chromium' }) }),
  offline: notice('browser.machineOffline', { name: 'laptop' }),
  old: notice('browser.machineOld', { name: 'laptop' }),
}
const FILES: Record<string, FilesState> = {
  ask: { ask: { id: 'ask-1', multiple: true, accept: 'image/*' } },
}
const NO_FILES: FilesState = { ask: null }

/** Where the agent goes, in shares of the page. */
const WAY: Omit<TabCursor, 'n'>[] = [
  { x: 0.3, y: 0.16, act: 'click', name: 'Лампа настольная' },
  { x: 0.4, y: 0.62, act: 'type', name: 'Промокод' },
  { x: 0.82, y: 0.88, act: 'click', name: 'Оплатить' },
  { x: 0.7, y: 0.18, act: 'hover', name: null },
]

/** The browser of an HTML that is late or does not start at once (BTN-2476): what each ask in turn takes, ms; the last goes for the rest. */
const STARTS: Record<string, { ms: number; fails?: true }[]> = {
  htmlLate: [{ ms: 9_000 }],
  htmlFails: [{ ms: 1_500, fails: true }, { ms: 4_000 }],
}

/** The routes of a real browser, as `scripts/tab-bench.ts` serves them. */
const REAL = 'real'

export const isLiveMode = (mode: string): boolean => mode === REAL || Object.hasOwn(PAGES, mode) || Object.hasOwn(OVER, mode) || Object.hasOwn(STARTS, mode)

/** The states of the line over an HTML in the isolated frame (BTN-2224, BTN-2476): the chat opens on that file. */
export const isHtmlMode = (mode: string): boolean => mode.startsWith('html')

/** What is painted and told, in English under `?content=en`. */
let word = <T>(value: T): T => value

/** The open tabs of `TABS`, told to the one watched. */
let openTabs: OpenTab[] = []
let tabsChanged = (_failed: Notice | null) => {}
function setTabs(next: OpenTab[], failed: Notice | null = null): void {
  openTabs = next
  tabsChanged(failed)
}
function popUp(opener: 'agent' | 'person'): void {
  if (openTabs.length >= TABS_EACH) return tabsChanged(FULL)
  let number = 1
  while (openTabs.some(({ name }) => name === `popup-${number}`)) number++
  setTabs([...openTabs, tabOf(`popup-${number}`, opener, `order/${number}`)])
}

/** The addresses given on the start screen, by the names of their tabs (BTN-2382). */
const asked = new Map<string, string>()

/** Puts a made-up browser behind the live tab: its page is drawn here and answers to a person's clicks, wheel and keys. */
export function fakeLiveTab(mode: string, english = false): void {
  if (mode === REAL) return
  fakeDownloads(mode)
  fakeSignIns(mode)
  // Only the lines over a mirror need one; nothing is drawn in it here.
  tabWays.mirrors = mode === 'inexact' || mode === 'captcha'
  if (english) word = withEnglishContent
  openTabs = TABS[mode]?.() ?? []
  tabWays.close = async (_session, name) => {
    await wait(OPEN_MS)
    setTabs(openTabs.filter((each) => each.name !== name))
    return {}
  }
  if (mode === 'popups') setTimeout(() => popUp('agent'), STEP_MS)
  const over = OVER[mode]
  const lacksEngine = over?.code === 'browser.noEngine'
  // The other reasons are of the tab `main` alone.
  let ready = over === undefined
  let downloading = false
  let opened = 0
  asked.clear()
  const installing = () => new NoticeError(notice('browser.noEngine', {}, { cause: notice('browser.installing', {}) }))
  tabWays.watch = (options) => (ready || options.tab === REPORT ? fakeWatch(mode, options) : refusedWatch(over!, options))
  tabWays.warm = async () => ({})
  let starts = 0
  tabWays.open = async (_session, { tab, file, url } = {}) => {
    const start = file === undefined ? undefined : STARTS[mode]?.[starts] ?? STARTS[mode]?.at(-1)
    starts++
    await wait(start?.ms ?? OPEN_MS)
    if (file !== undefined) {
      if (start?.fails === true) throw new NoticeError(notice('browser.notOpened', { file }))
      if (!ready && lacksEngine) throw downloading ? installing() : new NoticeError(over)
      return REPORT
    }
    if (tab === undefined) {
      if (mode === 'old') throw new NoticeError(over!)
      const name = `tab-${++opened + 1}`
      if (url !== undefined) asked.set(name, URL.canParse(url) && url.includes('//') ? url : `https://${url}/`)
      return name
    }
    if (!ready && lacksEngine) throw installing()
    ready = true
    return tab
  }
  tabWays.install = async () => {
    await wait(OPEN_MS)
    // The reasons of the line stay: nothing a press does brings a library or the network.
    if (isHtmlMode(mode) && over?.cause !== undefined) return {}
    downloading = true
    setTimeout(() => (ready = true), INSTALL_MS)
    return {}
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function refusedWatch(why: Notice, { onState }: TabWatchOptions): TabWatch {
  const tell = () => {
    onState({ at: 'opening' })
    return setTimeout(() => onState({ at: 'over', notice: why }), OPEN_MS)
  }
  let timer = tell()
  return { input: () => {}, give: async () => {}, retry: () => void (clearTimeout(timer), (timer = tell())), close: () => clearTimeout(timer) }
}

/** The thing under a point of the painted page, and where it is. */
function thingAt({ x, y }: { x: number; y: number }, { width, height }: { width: number; height: number }, scroll: number): { name: string; role: string; on: string; box: Box } {
  const side = sideOf(width)
  const inside = (box: Box) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
  const things = [
    { name: word('Оплатить'), role: 'button', on: '#pay', box: { x: width - side - 150, y: height - 70, width: 150, height: 44 } },
    ...GOODS.map((name, index) => ({ name: `${word(name)} ${(index + 2) * 340} ₴`, role: 'listitem', on: `li:nth-of-type(${index + 1})`, box: { x: side, y: 90 + index * 54 - scroll, width: width - side * 2, height: 46 } })),
  ]
  return things.find(({ box }) => inside(box)) ?? { name: word('Корзина'), role: 'document', on: 'body', box: { x: 0, y: 0, width, height } }
}

/** `anchor` holds the place's box on the painted page itself: that page never changes. */
function fakePlace({ x, y, area }: Extract<TabInput, { kind: 'point' }>, size: { width: number; height: number }, scroll: number, url: string): TabPlace {
  const thing = thingAt({ x, y }, size, scroll)
  const box = area === undefined ? thing.box : { x, y, ...area }
  const items = GOODS.map((name, index) => ({ name: word(name), at: 113 + index * 54 - scroll })).filter(({ at }) => at > box.y && at < box.y + box.height)
  return {
    of: area === undefined ? 'element' : 'area',
    url,
    title: word('Корзина — Магазин'),
    scroll: { x: 0, y: scroll },
    page: size,
    box,
    where: thing.role === 'document' ? [] : [word('Корзина')],
    on: area === undefined ? thing.on : null,
    role: area === undefined ? thing.role : '',
    text: area === undefined ? thing.name : '',
    items: area === undefined ? [] : items.map(({ name }) => `listitem "${name}"`),
    more: 0,
    anchor: { url, tight: false, nodes: [{ path: ['body'], tag: 'body', name: '' }], left: [0, box.x], top: [0, box.y + scroll], right: [0, box.width], bottom: [0, box.height] },
    noShot: null,
  }
}

function fakeWatch(mode: string, { tab, onFrame, onFiles, onPage, onPlace, onState }: TabWatchOptions): TabWatch {
  // A tab of the person's own is empty in any mode.
  const popup = tab === 'main' ? undefined : openTabs.find(({ name }) => name === tab)
  const url = asked.get(tab)
  const own = tab === 'main' || popup !== undefined || url !== undefined ? mode : tab === REPORT ? REPORT : 'empty'
  let page: PageState = own === REPORT ? REPORT_PAGE : { ...SHOP, ...PAGES[own], ...(url !== undefined && { url, back: false }), ...(popup !== undefined && { url: popup.url, back: false, failed: null }), tabs: openTabs }
  let files = FILES[own] ?? NO_FILES
  let size = { width: 800, height: 600 }
  let typed = ''
  let scroll = 0
  let dot: { x: number; y: number } | null = null
  let step = 0
  let picks = 0
  let quiet: ReturnType<typeof setTimeout> | undefined
  let closed = false

  const canvas = document.createElement('canvas')
  const draw = () => {
    Object.assign(canvas, size)
    paint(canvas, shownAddress(page.url), { typed, scroll, dot })
    canvas.toBlob(
      (blob) =>
        void blob?.arrayBuffer().then((bytes) => {
          if (!closed) void onFrame({ info: { ...size, scale: 1 }, jpeg: new Uint8Array(bytes) })
        }),
      'image/jpeg',
      0.9,
    )
  }
  const tell = (next: Partial<PageState>) => {
    page = { ...page, ...next }
    const { picker } = page
    onPage(word(picker === null ? page : { ...page, picker: { ...picker, box: { ...picker.box, ...fieldOf(size.width) } } }))
  }
  const cursor = (): TabCursor => {
    const at = WAY[step % WAY.length]!
    return { ...at, x: at.x * size.width, y: at.y * size.height, n: step }
  }
  const start = setTimeout(() => {
    onState({ at: 'live', ...(own === 'fromApp' && { app: true as const }) })
    onFiles(files)
    tell(own === 'live' ? { cursor: cursor() } : {})
    draw()
    if (own === 'lost' || own === 'restarting') setTimeout(() => !closed && onState({ at: own }), OPEN_MS)
  }, OPEN_MS)
  const steps = setInterval(() => {
    if (own !== 'live' || page.driver !== 'agent') return
    step += 1
    tell({ cursor: cursor() })
  }, STEP_MS)
  onState({ at: 'opening' })
  const changed = (failed: Notice | null) => tell({ tabs: openTabs, failed })
  tabsChanged = changed

  const drives = () => {
    clearTimeout(quiet)
    if (page.driver !== 'person') tell({ driver: 'person', waits: own === 'live' })
    quiet = setTimeout(() => tell({ driver: own === 'live' ? 'agent' : null, waits: false }), QUIET_MS)
  }
  let marks: readonly PlaceMark[] = []
  const place = () => {
    const spots = marks.map(({ id, anchor }): PlaceSpot => {
      const box = { x: anchor.left[1], y: anchor.top[1] - scroll, width: anchor.right[1], height: anchor.bottom[1] }
      return { id, box: anchor.url === page.url ? box : null, seen: anchor.url === page.url && box.y + box.height > 0 && box.y < size.height }
    })
    if (JSON.stringify(spots) !== JSON.stringify(page.spots)) tell({ spots })
  }
  const point = (ask: Extract<TabInput, { kind: 'point' }>) => {
    if (own === 'noPlace') return void onPlace({ id: ask.id, place: null, failed: true }, new Uint8Array())
    const found = fakePlace(ask, size, scroll, page.url)
    const part = document.createElement('canvas')
    Object.assign(part, { width: found.box.width + 16, height: found.box.height + 16 })
    part.getContext('2d')?.drawImage(canvas, 8 - found.box.x, 8 - found.box.y)
    part.toBlob((blob) => void blob?.arrayBuffer().then((bytes) => !closed && onPlace({ id: ask.id, place: found }, new Uint8Array(bytes))), 'image/jpeg', 0.9)
  }
  const input = (next: TabInput) => {
    if (next.kind === 'look') return tell({ under: next.at === null ? null : thingAt(next.at, size, scroll).box })
    if (next.kind === 'point') return point(next)
    if (next.kind === 'marks') {
      marks = next.marks
      return place()
    }
    if (next.kind === 'show') {
      const mark = marks.find(({ id }) => id === next.id)
      if (mark !== undefined && page.spots.find(({ id }) => id === next.id)?.seen !== true) scroll = Math.max(0, mark.anchor.top[1] - size.height / 2)
      place()
      return draw()
    }
    if (next.kind === 'size') {
      size = { width: next.width, height: next.height }
      if (page.picker !== null) tell({})
    } else if (next.kind === 'name') tell({ label: next.name === '' ? null : next.name })
    else if (next.kind === 'mouse' && next.type === 'move') return
    else {
      drives()
      if (next.kind === 'mouse') dot = { x: next.x, y: next.y }
      if (next.kind === 'mouse' && next.type === 'down' && openTabs.length > 0) popUp('person')
      if (next.kind === 'mouse' && next.type === 'down' && (own === 'list' || own === 'date')) {
        const opens = page.picker === null && next.y > 374 && next.y < 412
        tell({ picker: opens ? { ...pickerOf(own === 'list' ? 'select' : 'date'), id: `pick-${++picks}` } : null })
      }
      if (next.kind === 'pick') {
        if (next.value !== null) typed = page.picker?.options.find((option) => option.value === next.value)?.label ?? next.value
        tell({ picker: null })
      }
      if (next.kind === 'wheel') scroll = Math.max(0, scroll + next.dy)
      if (next.kind === 'text') typed += next.text
      if (next.kind === 'key' && next.type === 'down') typed = next.key === 'Backspace' ? typed.slice(0, -1) : typed + (next.text ?? '')
      if (own === 'suggest') {
        const pressed = next.kind === 'mouse' && next.type === 'down'
        if (pressed || next.kind === 'text' || (next.kind === 'key' && next.type === 'down')) {
          const found = pressed && !(next.y > 374 && next.y < 412) ? null : suggestionsOf(typed)
          tell({ picker: found && { ...found, id: page.picker?.id ?? `pick-${++picks}` } })
        }
      }
      if (next.kind === 'url') tell({ url: next.url.includes('://') ? next.url : `http://${next.url}`, title: '', back: true, failed: null })
    }
    place()
    draw()
  }
  return {
    input,
    give: async () => {
      await wait(OPEN_MS)
      onFiles((files = { ...files, ask: null }))
    },
    // Long enough on the way to be seen; a file named `big…` is refused.
    drop: async (dropped) => {
      await wait(STEP_MS)
      if (dropped.some((file) => file.name.startsWith('big'))) throw new NoticeError(notice('browser.filesTooLarge', { limit: 1 << 30 }))
    },
    retry: () => {},
    close: () => {
      closed = true
      if (tabsChanged === changed) tabsChanged = () => {}
      clearTimeout(start)
      clearTimeout(quiet)
      clearInterval(steps)
    },
  }
}

const GOODS = ['Лампа настольная', 'Полка дубовая', 'Стул складной', 'Плед шерстяной', 'Кружка']

function paint(canvas: HTMLCanvasElement, address: string, { typed, scroll, dot }: { typed: string; scroll: number; dot: { x: number; y: number } | null }): void {
  const to = canvas.getContext('2d')
  if (to === null) return
  const { width, height } = canvas
  to.fillStyle = address === '' ? '#ffffff' : '#f6f5f1'
  to.fillRect(0, 0, width, height)
  if (address === '') return
  const text = (value: string, x: number, y: number, px: number, color = '#222222') => {
    to.font = `${px}px system-ui, sans-serif`
    to.fillStyle = color
    to.fillText(word(value), x, y)
  }
  const side = sideOf(width)
  if (address.endsWith('/report.html')) {
    to.fillStyle = '#2a78d6'
    to.fillRect(0, -scroll, width, 150)
    text('Отчёт о прогоне', side, 90 - scroll, 34, '#ffffff')
    // The picture beside the file, which the isolated frame does not load.
    ;[90, 140, 110, 180, 60, 150].forEach((tall, index) => {
      to.fillStyle = index === 4 ? '#d2443a' : '#1baf7a'
      to.fillRect(side + index * 44, 400 - tall - scroll, 32, tall)
    })
    text('128 сценариев, 3 упали', side, 440 - scroll, 18)
    return
  }
  text('Корзина', side, 60 - scroll, 28)
  GOODS.forEach((name, index) => {
    const y = 90 + index * 54 - scroll
    to.fillStyle = '#ffffff'
    to.fillRect(side, y, width - side * 2, 46)
    text(name, side + 14, y + 29, 16)
    text(`${(index + 2) * 340} ₴`, width - side - 80, y + 29, 16)
  })
  const field = 90 + GOODS.length * 54 + 14 - scroll
  to.fillStyle = '#ffffff'
  to.fillRect(side, field, fieldOf(width).width, 38)
  text(typed === '' ? 'Промокод' : typed, side + 12, field + 25, 16, typed === '' ? '#8a8a8a' : '#222222')
  to.fillStyle = '#2f6f5e'
  to.fillRect(width - side - 150, height - 70, 150, 44)
  to.textAlign = 'center'
  text('Оплатить', width - side - 75, height - 42, 17, '#ffffff')
  to.textAlign = 'start'
  if (dot !== null) {
    to.fillStyle = '#c0392b'
    to.beginPath()
    to.arc(dot.x, dot.y, 5, 0, Math.PI * 2)
    to.fill()
  }
}

/** What the agent did in the browser, for the feed. */
export function fakePageCalls(ago: (minutes: number) => string): FeedLine[] {
  const call = (id: string, does: NonNullable<FeedLine['page']>['does'], extra: Partial<NonNullable<FeedLine['page']>> = {}): FeedLine => ({
    at: ago(0.3),
    kind: 'tool',
    tool: `page-${id}`,
    name: `mcp__plugin_browser_browser__tab_${does}`,
    text: `plugin_browser_browser tab_${does}`,
    took: 900,
    page: { does, tab: 'main', ...extra },
  })
  return [
    { at: ago(0.4), kind: 'text', text: 'Открываю корзину и прохожу оплату.' },
    call('1', 'open', { url: `${SITE}/cart` }),
    call('2', 'act', { steps: ['click', 'type', 'type', 'press'] }),
    call('3', 'shot'),
    call('4', 'open', { tab: 'docs', url: 'https://docs.example.com/guide/install' }),
    call('5', 'look', { tab: 'docs' }),
  ]
}
