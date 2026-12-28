import type { Browser } from 'playwright-core'

/** The side a model sees without scaling the picture down once more. */
export const SHEET_SIDE = 1_560
const GAP = 12
const PAD = 12
const LINE = 18
/** A caption needs this much whatever the picture is. */
const MIN_CELL = 150
const RENDER_MS = 10_000

/** One picture of a sheet, or words in its place. */
export interface Cell {
  /** The lines above the picture; a longer one is cut by the cell's width. */
  caption: string[]
  /**
   * A JPEG and the size of what is on it in CSS pixels: on a scaled screen it has more pixels of its own.
   * `undefined` — there is none, and `caption` says why.
   */
  picture: { data: Buffer; width: number; height: number } | undefined
  /** The part of the picture that is shown, in those CSS pixels. */
  part: { x: number; y: number; width: number; height: number }
}

export interface Placed {
  cell: Cell
  x: number
  y: number
  width: number
  scale: number
}

export interface Sheet {
  width: number
  height: number
  cells: Placed[]
}

/**
 * The cells in rows, in their order, on as many sheets as they need. `box` is the most a picture may take: it is scaled
 * down to it, and a small one up to twice its size.
 */
export function sheetsOf(cells: readonly Cell[], box: { width: number; height: number }): Sheet[] {
  const lines = Math.max(1, ...cells.map((each) => each.caption.length))
  const top = lines * LINE + 6
  const sheets: Sheet[] = []
  let sheet: Sheet | undefined
  let [x, y, row] = [PAD, PAD, 0]
  for (const cell of cells) {
    const scale = Math.min(2, box.width / cell.part.width, box.height / cell.part.height)
    const width = Math.max(MIN_CELL, Math.ceil(cell.part.width * scale))
    const height = top + Math.ceil(cell.part.height * scale)
    if (sheet !== undefined && x + width + PAD > SHEET_SIDE) {
      ;[x, y, row] = [PAD, y + row + GAP, 0]
    }
    if (sheet === undefined || y + height + PAD > SHEET_SIDE) {
      sheets.push((sheet = { width: 0, height: 0, cells: [] }))
      ;[x, y, row] = [PAD, PAD, 0]
    }
    sheet.cells.push({ cell, x, y, width, scale })
    sheet.width = Math.max(sheet.width, x + width + PAD)
    sheet.height = Math.max(sheet.height, y + height + PAD)
    row = Math.max(row, height)
    x += width + GAP
  }
  return sheets
}

/** How many cells of one size fit on one sheet. */
export function roomFor(part: { width: number; height: number }, lines: number, box: { width: number; height: number }): number {
  const scale = Math.min(2, box.width / part.width, box.height / part.height)
  const across = Math.floor((SHEET_SIDE - 2 * PAD + GAP) / (Math.max(MIN_CELL, Math.ceil(part.width * scale)) + GAP))
  const down = Math.floor((SHEET_SIDE - 2 * PAD + GAP) / (Math.ceil(part.height * scale) + lines * LINE + 6 + GAP))
  return Math.max(1, across) * Math.max(1, down)
}

const escaped = (text: string) => text.replace(/[&<>"]/g, (each) => `&#${each.charCodeAt(0)};`)

function htmlOf(sheet: Sheet): string {
  const cells = sheet.cells.map(({ cell, x, y, width, scale }) => {
    const { part, picture, caption } = cell
    const image = picture === undefined ? '' : `<img src="data:image/jpeg;base64,${picture.data.toString('base64')}" style="width:${picture.width}px;height:${picture.height}px;transform:scale(${scale}) translate(${-part.x}px,${-part.y}px)">`
    const lines = caption.map((line, index) => `<div class="${index === 0 ? 'first' : ''}">${escaped(line)}</div>`).join('')
    return `<section style="left:${x}px;top:${y}px;width:${width}px"><header>${lines}</header><figure style="width:${Math.ceil(part.width * scale)}px;height:${Math.ceil(part.height * scale)}px">${image}</figure></section>`
  })
  return `<!doctype html><style>
    body { margin: 0; width: ${sheet.width}px; height: ${sheet.height}px; background: #6b7280; font: 13px/${LINE}px system-ui, sans-serif; color: #fff; }
    section { position: absolute; } header { padding-bottom: 4px; } header div { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .first { font-weight: 700; } figure { margin: 0; overflow: hidden; background: #4b5563; } img { display: block; transform-origin: 0 0; }
  </style>${cells.join('')}`
}

/** The sheets as JPEGs, drawn by the browser in a context of its own that runs no script and reaches no network. */
export async function drawSheets(browser: Browser, sheets: readonly Sheet[]): Promise<Buffer[]> {
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true, viewport: { width: SHEET_SIDE, height: SHEET_SIDE } })
  try {
    const page = await context.newPage()
    const drawn: Buffer[] = []
    for (const sheet of sheets) {
      await page.setViewportSize({ width: sheet.width, height: sheet.height })
      await page.setContent(htmlOf(sheet), { waitUntil: 'load', timeout: RENDER_MS })
      drawn.push(await page.screenshot({ type: 'jpeg', quality: 82, timeout: RENDER_MS }))
    }
    return drawn
  } finally {
    await context.close().catch(() => {})
  }
}
