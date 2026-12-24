import type { ServerResponse } from 'node:http'
import { TAB_ASSET } from './browser/mirror-shape.js'

/**
 * The frame of a live tab's mirror (`web/src/mirror/page.ts`, BTN-2369) is a `data:` page, which takes this policy over
 * besides its own. There `'self'` matches nothing in Safari and Firefox, so what the mirror shows is named by the host.
 */
const pagePolicy = (host: string | undefined): string => {
  const own = host !== undefined && /^[\w.:[\]-]+$/.test(host) ? ` http://${host}${TAB_ASSET} https://${host}${TAB_ASSET}` : ''
  return [
    "default-src 'self'",
    "script-src 'self'",
    `style-src 'self' 'unsafe-inline' data:${own}`,
    `img-src 'self' data: blob:${own}`,
    `font-src 'self' data:${own}`,
    "media-src 'self' data: blob:",
    "frame-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/**
 * The empty page a session's HTML is written into (`web/public/file-frame.html`, BTN-2217): its scripts run with no
 * origin and no network, and only Even Keel's own page may frame it.
 */
const FRAME_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
  "style-src 'unsafe-inline' data:",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
  'sandbox allow-scripts',
].join('; ')

export function secureFrame(response: ServerResponse): void {
  response.setHeader('content-security-policy', FRAME_POLICY)
  response.setHeader('x-frame-options', 'SAMEORIGIN')
  response.setHeader('referrer-policy', 'no-referrer')
}

/** OAuth replaces the CSP with its hashed return script; attachments keep their own policy. */
export function securePage(response: ServerResponse): void {
  response.setHeader('content-security-policy', pagePolicy(response.req?.headers.host))
  response.setHeader('x-frame-options', 'DENY')
  response.setHeader('referrer-policy', 'no-referrer')
}
