// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cropOf, frameReady } from './mediaCrop.js'

const draw = vi.fn()
let sizes: number[][]

beforeEach(() => {
  draw.mockReset()
  sizes = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {}, drawImage: draw } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) {
    sizes.push([this.width, this.height])
    done(new Blob(['x'], { type: 'image/jpeg' }))
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the piece of a picture (BTN-2388)', () => {
  it("is cut in the file's own pixels, a large one made smaller", async () => {
    const image = document.createElement('img')
    const file = await cropOf(image, { x: 10, y: 20, width: 300, height: 100 }, 'area-a.jpg')
    expect([file?.name, file?.type]).toEqual(['area-a.jpg', 'image/jpeg'])
    expect(draw).toHaveBeenCalledExactlyOnceWith(image, 10, 20, 300, 100, 0, 0, 300, 100)
    await cropOf(image, { x: 0, y: 0, width: 4_000, height: 1_000 }, 'area-b.jpg')
    expect(sizes).toEqual([[300, 100], [2_000, 500]])
  })

  it('is none when the browser gives no pixels of the picture', async () => {
    draw.mockImplementation(() => {
      throw new DOMException('tainted', 'SecurityError')
    })
    expect(await cropOf(document.createElement('img'), { x: 0, y: 0, width: 10, height: 10 }, 'area-a.jpg')).toBeUndefined()
  })
})

describe('the frame of a video that was just moved', () => {
  const moved = () => {
    const video = document.createElement('video')
    Object.defineProperty(video, 'seeking', { value: true })
    return video
  }

  it('is waited for, but not for ever', async () => {
    const video = moved()
    const ready = frameReady(video)
    video.dispatchEvent(new Event('seeked'))
    await ready
    vi.useFakeTimers()
    const late = frameReady(moved())
    await vi.advanceTimersByTimeAsync(1_500)
    await late
  })
})
