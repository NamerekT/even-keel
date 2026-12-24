/** The size a browser shows a picture at, pixels. */
export interface PictureSize {
  width: number
  height: number
}

/** Enough of a file to reach a JPEG's frame past its profiles and thumbnails; the other formats need its first bytes. */
export const SIZE_HEAD_BYTES = 1024 * 1024

/** No browser shows a longer side; a broken header names one past the database's integer. */
const MAX_SIDE = 1_000_000

/** Reads a picture's size from its header; `type` is `sniffedType`'s. `null` — not a picture, broken, or without a size of its own. */
export function pictureSize(type: string, first: Uint8Array): PictureSize | null {
  const bytes = Buffer.from(first.buffer, first.byteOffset, first.byteLength)
  const size = sizeOf(type, bytes)
  if (size === null) return null
  const fits = (side: number) => side >= 1 && side <= MAX_SIDE
  return fits(size.width) && fits(size.height) ? size : null
}

function sizeOf(type: string, bytes: Buffer): PictureSize | null {
  switch (type) {
    case 'image/png':
      return bytes.length < 24 ? null : { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    case 'image/gif':
      return bytes.length < 10 ? null : { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
    case 'image/bmp':
      return bmpSize(bytes)
    case 'image/webp':
      return webpSize(bytes)
    case 'image/jpeg':
      return jpegSize(bytes)
    case 'image/svg+xml':
      return svgSize(bytes)
    default:
      return null
  }
}

function bmpSize(bytes: Buffer): PictureSize | null {
  if (bytes.length < 26) return null
  if (bytes.readUInt32LE(14) === 12) return { width: bytes.readUInt16LE(18), height: bytes.readUInt16LE(20) }
  // A negative height — the rows go from the top down.
  return { width: bytes.readInt32LE(18), height: Math.abs(bytes.readInt32LE(22)) }
}

function webpSize(bytes: Buffer): PictureSize | null {
  if (bytes.length < 30) return null
  switch (bytes.toString('latin1', 12, 16)) {
    case 'VP8 ':
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
    case 'VP8L': {
      const bits = bytes.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    case 'VP8X':
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 }
    default:
      return null
  }
}

/** The frame headers SOF0–SOF15 without DHT, JPG and DAC, which share their range. */
const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc

function jpegSize(bytes: Buffer): PictureSize | null {
  let turned = false
  for (let at = 2; at + 4 <= bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    // A marker may be padded with 0xff.
    if (marker === 0xff) {
      at += 1
      continue
    }
    const length = bytes.readUInt16BE(at + 2)
    if (length < 2) return null
    const body = bytes.subarray(at + 4, at + 2 + length)
    if (isFrame(marker)) {
      if (body.length < 5) return null
      const [height, width] = [body.readUInt16BE(1), body.readUInt16BE(3)]
      return turned ? { width: height, height: width } : { width, height }
    }
    // Orientations 5–8 lie on their side: the browser shows them turned.
    if (marker === 0xe1) turned ||= orientationOf(body) >= 5
    at += 2 + length
  }
  return null
}

/** The EXIF orientation of an APP1 segment, 1–8; 1 — upright, or none said. */
function orientationOf(segment: Buffer): number {
  if (segment.toString('latin1', 0, 6) !== 'Exif\0\0') return 1
  const tiff = segment.subarray(6)
  const little = tiff.toString('latin1', 0, 2) === 'II'
  const short = (at: number) => (at + 2 > tiff.length ? 0 : little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
  if (tiff.length < 8) return 1
  const directory = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
  const entries = short(directory)
  for (let index = 0; index < entries; index++) {
    const at = directory + 2 + index * 12
    if (at + 12 > tiff.length) return 1
    if (short(at) !== 0x0112) continue
    const value = short(at + 8)
    return value <= 8 ? value : 1
  }
  return 1
}

/** An SVG's root tag lies in its first kilobytes, where `sniffedType` finds it. */
const SVG_HEAD_BYTES = 16 * 1024
const ROOT_TAG = /<svg((?:[^>"']|"[^"]*"|'[^']*')*)>/i

/** Only sides in pixels: browsers do not agree on a drawing with a `viewBox` alone. */
function svgSize(bytes: Buffer): PictureSize | null {
  const text = bytes.toString('utf8', 0, Math.min(bytes.length, SVG_HEAD_BYTES)).replace(/<!--.*?-->/gs, '')
  const tag = ROOT_TAG.exec(text)?.[1]
  if (tag === undefined) return null
  const side = (name: string) => Math.round(Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*(\\d+(?:\\.\\d+)?)(?:px)?\\s*["']`).exec(tag)?.[1] ?? 0))
  return { width: side('width'), height: side('height') }
}
