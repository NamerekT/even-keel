import { motionMs } from './landing.js'

/** A notice of one line, px: it folds in `--motion-fold`, a taller one at about its speed. */
const LINE = 55

/** Folds that are about to grow from nothing: open for a reader already, not yet for the styles. A preview shows its cut text. */
const GROWING = '.ui-fold__body:not(.ui-fold__body--open, .ui-fold__body--preview, [inert])'

/** How long a notice of this height folds, ms: `line` for a notice of one line, longer for a taller one, `tall` at most. */
export function foldTime(height: number, line: number, tall: number): number {
  return Math.round(Math.min(Math.max(line, (line * height) / LINE), Math.max(line, tall)))
}

/**
 * Sets the time of a notice right before it folds (BTN-2359): `--fold-time` for its own height, margin and opacity,
 * `--fold-time-beside` on its list for what a neighbour changes with it. A fold inside the notice starts again from the
 * shared time (`fold.css`).
 */
export function setFoldTime(body: HTMLElement): void {
  const time = `${foldTime(fullHeight(body), motionMs(body, '--motion-fold', 120), motionMs(body, '--motion-fold-tall', 300))}ms`
  body.style.setProperty('--fold-time', time)
  const list = body.parentElement
  if (list?.classList.contains('ui-fold-list')) list.style.setProperty('--fold-time-beside', time)
}

/** The height with every notice inside at its own: those that come together with this one still take no room. */
function fullHeight(body: HTMLElement): number {
  const growing = [...body.querySelectorAll<HTMLElement>(GROWING)]
  return growing.reduce((sum, each) => sum + contentHeight(each) - each.offsetHeight, contentHeight(body))
}

const contentHeight = (body: HTMLElement): number => body.firstElementChild?.scrollHeight ?? 0
