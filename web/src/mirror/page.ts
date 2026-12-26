import { TAB_ASSET } from '../../../src/browser/mirror-shape.js'

/** The frame's script, built beside the page's own files (`mirror-frame.plugin.ts`). */
export const FRAME_SCRIPT = '/mirror-frame.js'

const STYLE = `
  html, body { margin: 0; height: 100%; overflow: hidden; overscroll-behavior: contain; background: #fff; }
  .replayer-wrapper { position: relative; }
  .replayer-wrapper iframe { display: block; border: 0; }
  .replayer-mouse { display: none; }
  .part { position: absolute; pointer-events: none; }
  .part:popover-open { position: fixed; inset: auto; margin: 0; border: 0; padding: 0; overflow: visible; background: transparent; }
  .catcher { position: fixed; bottom: 0; left: 0; width: 1px; height: 1px; padding: 0; border: 0; outline: none; opacity: 0; resize: none; font-size: 16px; }
`

/**
 * What the frame may do. Without `allow-same-origin` the frames inside it would each get an origin of their own, closed to
 * our script; the frame's own origin is none all the same, for its address is `data:`.
 */
export const FRAME_SANDBOX = 'allow-scripts allow-same-origin'

/** The page a live tab is mirrored in, as an address: our own script alone, and of the network only what the machine gives of the page. */
export function framePage(origin: string): string {
  const asset = origin + TAB_ASSET
  const policy = [
    "default-src 'none'",
    `script-src ${origin}${FRAME_SCRIPT}`,
    `style-src 'unsafe-inline' data: ${asset}`,
    `img-src data: blob: ${asset}`,
    `font-src data: ${asset}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ')
  const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="content-security-policy" content="${policy}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page</title><style>${STYLE}</style><body><script src="${origin}${FRAME_SCRIPT}"></script></body>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(page)}`
}
