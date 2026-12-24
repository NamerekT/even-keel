/** The desktop app (`desktop/`), Chromium with a mark of its own: the one name here the page translates. */
export const DESKTOP_APP = 'Even Keel app'

// The order matters: Edge and Opera carry "Chrome", Chrome carries "Safari", the iOS browsers their own marks.
const BROWSERS: [RegExp, string][] = [
  [/\bEvenKeel\//, DESKTOP_APP],
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\bOPR\/|\bOpera\b/, 'Opera'],
  [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
  [/\bCriOS\/|\bChrome\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
]

const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bLinux\b/, 'Linux'],
]

/** The name a sign-in gets in the devices list, from the browser's `User-Agent`: "Chrome on Windows". */
export function deviceNameOf(userAgent: string | undefined): string {
  const { browser, system } = deviceOf(userAgent)
  return system === '' ? 'Browser' : `${browser} on ${system}`
}

/** The browser and the system apart: `Browser` — not known; `''` — no system known. */
export function deviceOf(userAgent: string | undefined): { browser: string; system: string } {
  const agent = userAgent ?? ''
  const browser = BROWSERS.find(([mark]) => mark.test(agent))?.[1] ?? 'Browser'
  const system = SYSTEMS.find(([mark]) => mark.test(agent))?.[1] ?? ''
  return { browser, system }
}
