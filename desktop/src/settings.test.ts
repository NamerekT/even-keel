import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deviceIdOf, isAppEndpoint } from '../../src/notify/webpush/devices.js'
import { boundsOn, deviceOf, placeToKeep, SettingsFile } from './settings.js'

const file = () => join(mkdtempSync(join(tmpdir(), 'ek-desktop-')), 'app.json')

describe('SettingsFile', () => {
  it('starts without a hub and keeps what it is told', () => {
    const path = file()
    const settings = new SettingsFile(path)
    expect(settings.current).toMatchObject({ hub: null, bounds: null, maximized: false, toldTray: false, updateLater: null })
    settings.save({ hub: 'https://hub.example.com', bounds: { x: 1, y: 2, width: 800, height: 600 }, updateLater: '0.3.0' })
    const again = new SettingsFile(path).current
    expect(again).toMatchObject({ hub: 'https://hub.example.com', bounds: { x: 1, y: 2, width: 800, height: 600 }, updateLater: '0.3.0' })
    expect(again.device).toBe(settings.current.device)
  })

  it('keeps the folder of the downloads and that the person was asked of it', () => {
    const path = file()
    const settings = new SettingsFile(path)
    expect(settings.current).toMatchObject({ downloadsFolder: null, downloadsAsked: false })
    settings.save({ downloadsFolder: 'D:\\Files', downloadsAsked: true })
    expect(new SettingsFile(path).current).toMatchObject({ downloadsFolder: 'D:\\Files', downloadsAsked: true })
  })

  it("leaves a passkey's window to the site until the person holds it back", () => {
    const path = file()
    const settings = new SettingsFile(path)
    expect(settings.current.holdPasskeys).toBe(false)
    settings.save({ holdPasskeys: true })
    expect(new SettingsFile(path).current.holdPasskeys).toBe(true)
  })

  it('keeps the id it made on the first start', () => {
    const path = file()
    expect(new SettingsFile(path).current.device).toBe(new SettingsFile(path).current.device)
  })

  it('takes a broken file and foreign values as none', () => {
    const path = file()
    writeFileSync(path, '{"hub": "file:///x", "bounds": {"x": "1"}, "device": 5, "language": "de"')
    expect(new SettingsFile(path).current).toMatchObject({ hub: null, bounds: null })
    writeFileSync(path, '{"hub": "file:///x", "bounds": {"x": "1"}, "device": 5, "language": "de"}')
    expect(new SettingsFile(path).current).toMatchObject({ hub: null, bounds: null, language: null })
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ hub: null })
  })
})

describe('deviceOf', () => {
  it('is a device the hub takes, under the id the hub gives it', () => {
    const device = deviceOf('0b7f6a52-7a3e-4d5c-9a41-2f1f3f0f9a11')
    expect(isAppEndpoint(device.endpoint)).toBe(true)
    expect(device.id).toBe(deviceIdOf(device.endpoint))
  })
})

describe('boundsOn', () => {
  const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 2560, height: 1400 }]
  it('keeps a window whose strip is on a screen', () => {
    const bounds = { x: 2000, y: 100, width: 1200, height: 800 }
    expect(boundsOn(bounds, screens)).toEqual(bounds)
  })

  it('leaves the place of a screen that is gone, but not the size', () => {
    expect(boundsOn({ x: 5000, y: 100, width: 1200, height: 800 }, screens)).toEqual({ width: 1200, height: 800 })
    expect(boundsOn({ x: 100, y: -500, width: 1200, height: 800 }, screens)).toEqual({ width: 1200, height: 800 })
  })

  it('has a size for the first start', () => {
    expect(boundsOn(null, screens)).toEqual({ width: 1440, height: 900 })
  })
})

describe('placeToKeep', () => {
  const asked = { width: 1100, height: 700 }
  const got = { width: 1108, height: 707 }
  it('keeps the size it asked for while nobody has resized the window, wherever it was moved', () => {
    expect(placeToKeep({ x: 5, y: 6, ...got }, asked, got)).toEqual({ x: 5, y: 6, width: 1100, height: 700 })
  })

  it('keeps the size the person gave the window', () => {
    expect(placeToKeep({ x: 5, y: 6, width: 900, height: 707 }, asked, got)).toEqual({ x: 5, y: 6, width: 900, height: 707 })
  })
})
