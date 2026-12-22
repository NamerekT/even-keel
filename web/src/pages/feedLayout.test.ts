// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import { growInPlace } from './feedLayout.js'

const VIEW = 600

let list: HTMLElement
let block: HTMLElement
/** The block's place in the feed's content and its height. */
let top = 0
let height = 0

beforeEach(() => {
  document.body.innerHTML = '<div class="transcript__scroll"><div></div></div>'
  list = document.querySelector('.transcript__scroll')!
  block = list.firstElementChild as HTMLElement
  Object.defineProperty(list, 'clientHeight', { value: VIEW })
  list.getBoundingClientRect = () => new DOMRect(0, 50, 400, VIEW)
  block.getBoundingClientRect = () => new DOMRect(0, 50 + top - list.scrollTop, 400, height)
})

const grow = (to: number) => growInPlace(block, () => { height = to })

it('keeps the lines under a block that grew above the view where they were (EKR-250)', () => {
  top = 100
  height = 40
  list.scrollTop = 1000
  grow(374)
  expect(height).toBe(374)
  expect(list.scrollTop).toBe(1334)
})

it('keeps the lines under a block in the upper half of the view, and the lines over one in the lower half', () => {
  top = 1000
  height = 40
  list.scrollTop = 900
  grow(374)
  expect(list.scrollTop).toBe(1234)

  height = 40
  list.scrollTop = 600
  grow(374)
  expect(list.scrollTop).toBe(600)
})

it('leaves the feed alone when the block is below the view, and only changes a block outside a feed', () => {
  top = 5000
  height = 40
  list.scrollTop = 900
  grow(374)
  expect(list.scrollTop).toBe(900)

  document.body.append(block)
  grow(40)
  expect(height).toBe(40)
  growInPlace(null, () => { height = 7 })
  expect(height).toBe(7)
})
