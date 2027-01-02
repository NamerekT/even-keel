import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The public half of a key nobody kept: it alone gives the extension its id. */
const KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAmlU69I5yDLB3E8igH/Kd7lnwSUYfKaTJZ/mN1ILs94Q3gdqfO0Rir0V88xR5C+LmUdK9HXH6CavvTYbON3ElENpcOXFGZn5zTuP840JtQs9ixAlLysx7RrWZvNztQPK62aYKAzdKCNlFXewVpKO0F3/klyXYZe9eCIyAXfjeumnx7zmOeIjitokeNhVUDRl6P4lFMcF/d2OzZvRuybkGyJPXdyCUosyYbHEvXNFn6PlzvoKtFLCnHYpJUtaC9LKJFY2+HC0W7XFKjb0L8ffme95tjBozppAfioqKJ/34EtPxaoNZPWPdtU52Ntgj/Dkot171mNJLIG6tIPpB/amE0QIDAQAB'
export const CAPTURE_ID = 'nfbmccabodilflokefijjipkecglihfa'
export const CAPTURE_URL = `chrome-extension://${CAPTURE_ID}/capture.html`
/** What the page calls with each thing it has to tell: the id of the capture, a JSON head, a line break, the bytes in base64. */
export const TOLD = 'evenKeelTold'

/**
 * Writes the extension that may capture a tab and gives the flags a browser needs for it. No site sees the extension: it
 * opens nothing of its own to them. The scale is the surface's alone: a page and a picture of it keep the density they had.
 */
export function captureFlags(dir: string): string[] {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Even Keel', version: '1', key: KEY, permissions: ['tabCapture', 'debugger'] }))
  writeFileSync(join(dir, 'capture.html'), '<!doctype html><meta charset="utf-8"><title>Even Keel</title>')
  return [`--load-extension=${dir}`, `--disable-extensions-except=${dir}`, `--allowlisted-extension-id=${CAPTURE_ID}`, '--force-device-scale-factor=2']
}

/**
 * The tab to capture: a CDP target of this browser, or a view of Electron. Its id is good for one capture and for ten
 * seconds, so the page asks for one at each (`wants`); `done` — the capture is over.
 */
export type CaptureSource = { target: string } | { stream(): string; done?(): void }

export interface CaptureSize {
  /** The page's visible part, CSS pixels. */
  width: number
  height: number
  /** Pixels of the video to one of the page, 2 at most. */
  density: number
}

/** What the page tells of one capture. */
export type Told =
  /** The capture number `at` of the tab goes, and waits for `laid` of that number. */
  | { is: 'opened'; at: number }
  /** It waits for `take` of an id of the view. */
  | { is: 'wants' }
  | { is: 'frame'; n: number; key: boolean; codec: string; width: number; height: number }
  /** Nothing has moved for a while, and the last frame went out sharp: it may sleep. */
  | { is: 'still' }
  /** Opus packets of the tab's sound, each after its length of 2 bytes (`soundPackets`). */
  | { is: 'sound' }
  /** Told of a tab that is listened to (`listen`), at once and at each change. */
  | { is: 'audible'; on: boolean }
  | { is: 'failed'; why: string }

/**
 * The hidden page (BTN-2480, `docs/browser/live.md`), as text for the reason of `in-page.ts`. It captures tabs of its
 * browser and encodes them; `evenKeelCapture` is what `Capture` calls. H.264 as Annex B: a key frame brings its own
 * parameters, so a viewer may begin at any. A tab gives one stream at a time, so its sound (BTN-2481) is taken by the
 * capture of its picture, or by one of its own where nobody wants a picture.
 */
export const CAPTURE = `(() => {
  const FPS = 30
  /** An encoder slower than this at the full density gets the plain one while the page moves, ms a frame. */
  const HEAVY_MS = 18
  const HEAVY_FOR_MS = 30000
  /** So long without a new frame is a page that stopped, and then the last frame goes once more, whole and sharp. */
  const STOPPED_MS = 150
  const STOPPED_SLOW_MS = 600
  const SLEEP_MS = 300
  const AWAKE_MS = 80
  const FIRST_MS = 1000
  /** A tab given its size anew draws itself in this long; the frame before that is of the window's size. */
  const LAID_MS = 60
  const MOST_PIXELS = 9400000
  /** Sound this long silent is not sent. */
  const QUIET_S = 0.5
  /** Packets of 20 ms told at once. */
  const PACKETS = 3
  const all = new Map()
  /** The tabs listened to for being audible, by the id of the listener. */
  const ears = new Map()
  const tell = (id, head, body) => ${TOLD}(id + ' ' + JSON.stringify(head) + '\\n' + (body || ''))
  const codecOf = (width, height) => {
    const blocks = Math.ceil(width / 16) * Math.ceil(height / 16)
    return 'avc1.4200' + (blocks <= 3600 ? '1f' : blocks <= 8704 ? '2a' : '33')
  }
  const even = (value) => Math.max(2, Math.round(value / 2) * 2)
  const sizeAt = (size, density) => ({ width: even(size.width * density), height: even(size.height * density) })
  const configOf = ({ width, height }) => {
    const codec = codecOf(width, height)
    return { codec, width, height, framerate: FPS, latencyMode: 'realtime', contentHint: 'text', bitrate: Math.round(Math.min(10e6, Math.max(1.5e6, width * height * (width * height > 1500000 ? 2 : 4)))), avc: { format: 'annexb' } }
  }
  const tabOf = async (target) => (await chrome.debugger.getTargets()).find((each) => each.id === target)?.tabId
  const streamOf = async (source, size, hears, ask) => {
    let id
    if (source.target === undefined) id = await ask()
    else {
      const found = await tabOf(source.target)
      if (found === undefined) throw new Error('the tab to capture is gone')
      id = await chrome.tabCapture.getMediaStreamId({ targetTabId: found })
    }
    const taken = (more) => ({ mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: id, ...more } })
    // No maxFrameRate: the track would drop a frame that comes sooner than that after the one before, and of a page that
    // then stands still no other follows (BTN-2869). Chromium takes 30 a second by itself.
    return navigator.mediaDevices.getUserMedia({ ...(size && { video: taken({ maxWidth: size.width, maxHeight: size.height }) }), ...(hears && { audio: taken() }) })
  }
  const listen = async (id, { target }) => {
    ears.set(id, undefined)
    const tab = await tabOf(target)
    const { audible } = await chrome.tabs.get(tab)
    // Given up while it was asked for.
    if (!ears.has(id)) return
    ears.set(id, tab)
    tell(id, { is: 'audible', on: audible === true })
  }
  // A view of the desktop app has no tabs of the extension's kind.
  globalThis.chrome?.tabs?.onUpdated.addListener((tab, { audible }) => {
    if (audible === undefined) return
    for (const [id, of] of ears) if (of === tab) tell(id, { is: 'audible', on: audible })
  })
  const small = new OffscreenCanvas(16, 16).getContext('2d', { willReadFrequently: true })
  const isBlack = (frame) => {
    small.drawImage(frame, 0, 0, 16, 16)
    return small.getImageData(0, 0, 16, 16).data.every((value, at) => at % 4 === 3 || value === 0)
  }

  class Captured {
    constructor(id, source) {
      Object.assign(this, { id, source, n: 0, limit: 0, slow: false, encoding: 0, average: 0, heavyUntil: 0, wantsKey: true, held: false, hears: false, packets: [], quiet: 0, beginning: 0, opened: 0, laying: false, over: false, turn: Promise.resolve() })
    }

    /** Captures the tab's picture at this size from now on, none where there is no size. The capture before goes first: a tab gives one at a time. */
    begin(size) {
      clearTimeout(this.wakes)
      this.asked = size
      this.beginning++
      this.turn = this.turn.then(() => this.open(size)).catch((error) => this.fail(error)).then(() => void this.beginning--)
      return this.turn
    }
    hear(on) {
      if (on === this.hears) return
      this.hears = on
      return this.begin(this.asked)
    }
    async open(asked) {
      if (this.over || asked !== this.asked) return
      let size
      if (asked) {
        const most = Math.sqrt(MOST_PIXELS / (asked.width * asked.height))
        size = { ...asked, density: Math.min(asked.density, 2, most) }
        if (size.density > 1 && !(await VideoEncoder.isConfigSupported(configOf(sizeAt(size, size.density)))).supported) size.density = 1
      }
      clearTimeout(this.stops)
      this.sharpen = this.still = false
      this.stopTracks()
      this.drop('raw')
      this.drop('last')
      if (!size) this.closeEncoder()
      const hears = this.hears
      if (!size && !hears) return
      const stream = await streamOf(this.source, size && sizeAt(size, size.density), hears, () => this.ask())
      if (this.over) return stream.getTracks().forEach((each) => each.stop())
      this.sound = stream.getAudioTracks()[0]
      if (this.sound) void this.listen(this.sound)
      const track = stream.getVideoTracks()[0]
      if (!track) return
      this.track = track
      this.size = size
      this.doubted = false
      this.laying = true
      tell(this.id, { is: 'opened', at: ++this.opened })
      track.enabled = !this.held
      // The first frame of a page that stands still comes once, and on a busy machine it may be lost.
      if (!this.held) this.wakes = setTimeout(() => this.begin(this.asked), FIRST_MS)
      void this.read(track, new MediaStreamTrackProcessor({ track }).readable.getReader())
    }
    ask() {
      return new Promise((done) => {
        this.answer = done
        tell(this.id, { is: 'wants' })
      })
    }
    take(id) {
      this.answer?.(id)
    }
    laid(at) {
      setTimeout(() => {
        if (at !== this.opened) return
        this.laying = false
        this.push()
      }, LAID_MS)
    }
    async read(track, reader) {
      for (;;) {
        const { value, done } = await reader.read()
        if (this.track !== track || this.over) return void value?.close()
        if (done) return this.fail(new Error('the capture ended'))
        // A track that is off gives black frames in the place of the tab's, and one may come after it is on again.
        if (!track.enabled || (this.doubted && isBlack(value))) {
          value.close()
          continue
        }
        this.doubted = false
        clearTimeout(this.wakes)
        this.drop('raw')
        this.raw = value
        this.moves()
        this.push()
      }
    }

    async listen(track) {
      const reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
      for (;;) {
        const { value, done } = await reader.read()
        if (this.sound !== track || this.over || done) return void value?.close()
        this.encodeSound(value)
        value.close()
      }
    }
    encodeSound(data) {
      const samples = new Float32Array(data.numberOfFrames)
      let loud = false
      for (let channel = 0; channel < data.numberOfChannels && !loud; channel++) {
        data.copyTo(samples, { planeIndex: channel, format: 'f32-planar' })
        loud = samples.some((value) => value !== 0)
      }
      this.quiet = loud ? 0 : this.quiet + data.numberOfFrames / data.sampleRate
      if (this.quiet > QUIET_S) return
      if (!this.voice || this.voice.state === 'closed') {
        this.voice = new AudioEncoder({ output: (chunk) => this.said(chunk), error: (error) => this.fail(error) })
        this.voice.configure({ codec: 'opus', sampleRate: data.sampleRate, numberOfChannels: data.numberOfChannels, bitrate: 64000 })
      }
      this.voice.encode(data)
    }
    said(chunk) {
      this.packets.push(chunk)
      if (this.packets.length < PACKETS) return
      const bytes = new Uint8Array(this.packets.reduce((sum, each) => sum + 2 + each.byteLength, 0))
      let at = 0
      for (const each of this.packets) {
        new DataView(bytes.buffer).setUint16(at, each.byteLength)
        each.copyTo(bytes.subarray(at + 2))
        at += 2 + each.byteLength
      }
      this.packets = []
      tell(this.id, { is: 'sound' }, bytes.toBase64())
    }

    moves() {
      this.sharpen = this.still = false
      clearTimeout(this.stops)
      this.stops = setTimeout(() => {
        this.sharpen = true
        this.push()
        this.rest()
      }, this.slow ? STOPPED_SLOW_MS : STOPPED_MS)
    }
    rest() {
      clearTimeout(this.stops)
      this.stops = setTimeout(() => {
        if (this.sharpen || this.encoding > 0 || this.raw) return this.rest()
        this.still = true
        tell(this.id, { is: 'still' })
      }, SLEEP_MS)
    }

    push() {
      if (this.over || this.laying || this.encoding > 0 || this.n >= this.limit) return
      const again = this.raw === undefined
      const frame = this.raw ?? (this.sharpen || this.wantsKey ? this.last : undefined)
      if (frame === undefined) return
      const plain = this.size.density > 1 && !this.sharpen && !again && (this.slow || performance.now() < this.heavyUntil)
      const to = sizeAt(this.size, plain ? 1 : this.size.density)
      if (again) this.sharpen = false
      if (this.encoder === undefined || this.encoder.state === 'closed') this.make()
      if (this.to?.width !== to.width || this.to?.height !== to.height) {
        this.to = to
        this.encoder.configure(configOf(to))
        this.wantsKey = true
      }
      const [key, at, full] = [this.wantsKey, performance.now(), !plain]
      const copy = new VideoFrame(frame, { timestamp: Math.round(at * 1000) })
      if (!again) {
        this.drop('last')
        this.last = frame
        this.raw = undefined
      }
      this.wantsKey = false
      this.encoding++
      this.now = { key, at, full, codec: codecOf(to.width, to.height), width: this.size.width, height: this.size.height }
      this.encoder.encode(copy, { keyFrame: key })
      copy.close()
    }
    make() {
      this.to = undefined
      this.encoder = new VideoEncoder({ output: (chunk) => this.made(chunk), error: (error) => this.fail(error) })
    }
    made(chunk) {
      const { at, full, codec, width, height } = this.now
      this.encoding = 0
      const key = chunk.type === 'key'
      if (full && !key) {
        this.average += (performance.now() - at - this.average) * 0.2
        if (this.average > HEAVY_MS) {
          this.heavyUntil = performance.now() + HEAVY_FOR_MS
          this.average = 0
        }
      }
      const bytes = new Uint8Array(chunk.byteLength)
      chunk.copyTo(bytes)
      tell(this.id, { is: 'frame', n: ++this.n, key, codec, width, height }, bytes.toBase64())
      this.push()
    }

    grant(limit, slow) {
      this.limit = limit
      this.slow = slow
      this.push()
    }
    key() {
      this.wantsKey = true
      this.push()
    }
    /** Nothing is taken off the tab, and it costs nothing, until \`wake\`. */
    sleep() {
      // A frame that came since it was told still is to be followed by another word of it. With the sound on it stays
      // awake: the wake begins the capture anew where no frame comes, and the sound would break off.
      if (!this.still || this.held || this.hears) return
      clearTimeout(this.wakes)
      this.track.enabled = false
    }
    wake() {
      if (!this.track || this.held) return
      this.doubted ||= !this.track.enabled
      this.track.enabled = true
      // What changed while nothing was taken may bring no frame: a capture begun anew always gives one.
      clearTimeout(this.wakes)
      if (this.beginning === 0) this.wakes = setTimeout(() => this.begin(this.asked), AWAKE_MS)
    }
    /** A picture is taken of a part of the page: what the tab shows meanwhile is not the page. */
    hold(on) {
      this.held = on
      if (!on) return this.wake()
      clearTimeout(this.wakes)
      if (this.track) this.track.enabled = false
    }

    drop(what) {
      this[what]?.close()
      this[what] = undefined
    }
    fail(error) {
      if (this.over) return
      this.end()
      tell(this.id, { is: 'failed', why: String(error?.message ?? error) })
    }
    end() {
      this.over = true
      all.delete(this.id)
      clearTimeout(this.stops)
      clearTimeout(this.wakes)
      this.stopTracks()
      this.drop('raw')
      this.drop('last')
      this.closeEncoder()
    }
    stopTracks() {
      this.track?.stop()
      this.sound?.stop()
      this.track = this.sound = undefined
      if (this.voice && this.voice.state !== 'closed') this.voice.close()
      this.packets = []
      this.quiet = 0
      this.laying = false
    }
    /** With it goes what it had not made yet. */
    closeEncoder() {
      if (this.encoder && this.encoder.state !== 'closed') this.encoder.close()
      this.encoder = undefined
      this.encoding = 0
      this.wantsKey = true
    }
  }

  globalThis.evenKeelCapture = (id, what, ...given) => {
    if (what === 'start') {
      const captured = new Captured(id, given[0])
      all.set(id, captured)
      captured.hears = given[2]
      return void captured.begin(given[1])
    }
    if (what === 'listen') return void listen(id, given[0]).catch(() => {})
    if (what === 'deaf') return void ears.delete(id)
    all.get(id)?.[what](...given)
  }
})()`
