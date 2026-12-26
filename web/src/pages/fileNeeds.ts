/** Whether an HTML file loads anything from beside it or from the network: the page's isolated frame shows one that does not whole (BTN-2476). */

const LOADED = 'img, script, iframe, source, video, audio, embed, track, input[type=image], object, image, use, link'
/** What a script loads by itself; its addresses are not looked at. */
const LOADS = /\b(?:fetch|importScripts|import)\s*\(|\bimport\s+(?:[\w*{][^'"`;]*\bfrom\s*)?['"]|\bnew\s+(?:XMLHttpRequest|EventSource|WebSocket|(?:Shared)?Worker|Image|Audio)\b|\.src\s*=[^=]/
const LINKS = /\b(?:stylesheet|icon|preload|modulepreload|manifest)\b/i
const SCRIPT_TYPE = /^(?:|module|(?:text|application)\/(?:javascript|ecmascript))$/i

/** Not in the file itself, nor nowhere. */
const away = (address: string | null): boolean => address !== null && !/^\s*(?:$|#|data:|blob:|about:|javascript:)/i.test(address)

const styleLoads = (css: string): boolean =>
  /@import\b/i.test(css) || [...css.matchAll(/\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)].some(([, double, single, bare]) => away(double ?? single ?? bare ?? null))

export function needsMore(html: string): boolean {
  const page = new DOMParser().parseFromString(html, 'text/html')
  for (const each of page.querySelectorAll(LOADED)) {
    const tag = each.localName
    if (tag === 'link') {
      if (LINKS.test(each.getAttribute('rel') ?? '') && away(each.getAttribute('href'))) return true
      continue
    }
    const addresses = tag === 'image' || tag === 'use' ? ['href', 'xlink:href'] : tag === 'object' ? ['data'] : ['src', 'poster']
    if (addresses.some((name) => away(each.getAttribute(name)))) return true
    if (away(each.getAttribute('srcset'))) return true
  }
  if ([...page.querySelectorAll('style')].some((each) => styleLoads(each.textContent ?? ''))) return true
  if ([...page.querySelectorAll('[style]')].some((each) => styleLoads(each.getAttribute('style') ?? ''))) return true
  return [...page.querySelectorAll('script:not([src])')].some((each) => SCRIPT_TYPE.test(each.getAttribute('type') ?? '') && LOADS.test(each.textContent ?? ''))
}
