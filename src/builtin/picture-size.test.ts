import { describe, expect, it } from 'vitest'
import { pictureSize } from './picture-size.js'

const u16 = (value: number) => Buffer.from([value >> 8, value & 0xff])
const segment = (marker: number, body: Buffer) => Buffer.concat([Buffer.from([0xff, marker]), u16(body.length + 2), body])
const frame = (marker: number, width: number, height: number) => segment(marker, Buffer.concat([Buffer.from([8]), u16(height), u16(width), Buffer.from([3])]))
const jpeg = (...parts: Buffer[]) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts])

function exif(orientation: number, little: boolean): Buffer {
  const tiff = Buffer.alloc(26)
  tiff.write(little ? 'II' : 'MM', 0, 'latin1')
  const [short, long] = little
    ? [(value: number, at: number) => tiff.writeUInt16LE(value, at), (value: number, at: number) => tiff.writeUInt32LE(value, at)]
    : [(value: number, at: number) => tiff.writeUInt16BE(value, at), (value: number, at: number) => tiff.writeUInt32BE(value, at)]
  short(42, 2)
  long(8, 4)
  short(1, 8)
  short(0x0112, 10)
  short(3, 12)
  long(1, 14)
  short(orientation, 18)
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]))
}

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes)
  bytes.write('IHDR', 12, 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

function webp(kind: string, body: number[]): Buffer {
  const bytes = Buffer.alloc(40)
  bytes.write('RIFF', 0, 'latin1')
  bytes.write(`WEBP${kind}`, 8, 'latin1')
  Buffer.from(body).copy(bytes, 20)
  return bytes
}

function bmp(header: number, width: number, height: number): Buffer {
  const bytes = Buffer.alloc(54)
  bytes.write('BM', 0, 'latin1')
  bytes.writeUInt32LE(header, 14)
  if (header === 12) {
    bytes.writeUInt16LE(width, 18)
    bytes.writeUInt16LE(height, 20)
  } else {
    bytes.writeInt32LE(width, 18)
    bytes.writeInt32LE(height, 22)
  }
  return bytes
}

const svg = (text: string) => pictureSize('image/svg+xml', Buffer.from(text))

describe('the size of a picture by its header (BTN-2255)', () => {
  it('reads PNG, GIF and BMP', () => {
    expect(pictureSize('image/png', png(1600, 900))).toEqual({ width: 1600, height: 900 })
    expect(pictureSize('image/gif', Buffer.from([...Buffer.from('GIF89a'), 0x40, 0x01, 0xc8, 0x00]))).toEqual({ width: 320, height: 200 })
    expect(pictureSize('image/bmp', bmp(40, 640, 480))).toEqual({ width: 640, height: 480 })
    expect(pictureSize('image/bmp', bmp(40, 640, -480))).toEqual({ width: 640, height: 480 })
    expect(pictureSize('image/bmp', bmp(12, 64, 48))).toEqual({ width: 64, height: 48 })
  })

  it('reads the three kinds of WebP', () => {
    expect(pictureSize('image/webp', webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x46, 0x84, 0x03]))).toEqual({ width: 1600, height: 900 })
    // 14 bits each, one less than the side: 1599 and 899.
    const bits = 1599 | (899 << 14)
    expect(pictureSize('image/webp', webp('VP8L', [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff]))).toEqual({ width: 1600, height: 900 })
    expect(pictureSize('image/webp', webp('VP8X', [0, 0, 0, 0, 0x3f, 0x06, 0, 0x83, 0x03, 0]))).toEqual({ width: 1600, height: 900 })
  })

  it('reads a JPEG past its other segments, and a Huffman table is no frame', () => {
    const table = segment(0xc4, Buffer.from([0, 9, 9, 9, 9, 9, 9, 9]))
    expect(pictureSize('image/jpeg', jpeg(segment(0xe0, Buffer.alloc(14)), segment(0xe2, Buffer.alloc(60_000)), table, frame(0xc0, 1600, 900)))).toEqual({ width: 1600, height: 900 })
    expect(pictureSize('image/jpeg', jpeg(Buffer.from([0xff, 0xff]), frame(0xc2, 40, 30)))).toEqual({ width: 40, height: 30 })
  })

  it('turns the sides of a phone\'s photo the browser shows turned', () => {
    for (const little of [true, false]) {
      expect(pictureSize('image/jpeg', jpeg(exif(6, little), frame(0xc0, 4000, 3000)))).toEqual({ width: 3000, height: 4000 })
      expect(pictureSize('image/jpeg', jpeg(exif(3, little), frame(0xc0, 4000, 3000)))).toEqual({ width: 4000, height: 3000 })
    }
  })

  it('reads an SVG with both sides in pixels, on the root element only', () => {
    expect(svg('<?xml version="1.0"?><!-- <svg width="1" height="1"> --><svg xmlns="http://www.w3.org/2000/svg" width="320px" height=\'180.4\' viewBox="0 0 1 1"/>')).toEqual({ width: 320, height: 180 })
    expect(svg('<svg viewBox="0 0 10 10"><rect width="5" height="5"/></svg>')).toBeNull()
    expect(svg('<svg width="100%" height="50"/>')).toBeNull()
    expect(svg('<svg stroke-width="2" height="50"/>')).toBeNull()
  })

  it('says nothing of a file cut short, broken, of no size or not a picture', () => {
    expect(pictureSize('image/png', png(1600, 900).subarray(0, 20))).toBeNull()
    expect(pictureSize('image/png', png(0, 900))).toBeNull()
    expect(pictureSize('image/png', png(0xffffffff, 900))).toBeNull()
    expect(pictureSize('image/gif', Buffer.from('GIF8'))).toBeNull()
    expect(pictureSize('image/webp', webp('ALPH', []))).toBeNull()
    expect(pictureSize('image/webp', Buffer.from('RIFF0000WEBPVP8X'))).toBeNull()
    expect(pictureSize('image/bmp', Buffer.from('BM'))).toBeNull()
    expect(pictureSize('image/jpeg', jpeg(segment(0xe0, Buffer.alloc(14))))).toBeNull()
    expect(pictureSize('image/jpeg', jpeg(frame(0xc0, 1600, 900).subarray(0, 6)))).toBeNull()
    expect(pictureSize('image/jpeg', jpeg(Buffer.from([0xff, 0xe0, 0, 0]), frame(0xc0, 1, 1)))).toBeNull()
    expect(pictureSize('image/jpeg', jpeg(exif(6, true).subarray(0, 14)))).toBeNull()
    expect(pictureSize('application/octet-stream', png(1600, 900))).toBeNull()
  })
})
