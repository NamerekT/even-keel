import { WebContentsView } from 'electron'
import { within } from '../../src/browser/wait.js'
import type { StillView } from './still.js'

/** What the still is waited for at most: a window nobody sees draws nothing. */
const DRAW_MS = 500
const PAGE = 'data:text/html,<body style="margin:0;overflow:hidden"><img alt="" style="display:block;width:100vw;height:100vh;visibility:hidden">'
// Hidden whenever it holds no decoded picture: Chromium draws a frame around one that loads, and a broken image's icon
// in one whose `src` was taken off.
const PAINT = `async (src) => {
  const image = document.querySelector('img')
  image.style.visibility = 'hidden'
  if (src !== null) {
    image.src = src
    await image.decode()
    image.style.visibility = 'visible'
  }
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
}`

export function stillView(): StillView {
  const view = new WebContentsView({ webPreferences: { sandbox: true, backgroundThrottling: false } })
  view.setBackgroundColor('#00000000')
  const contents = view.webContents
  const loaded = contents.loadURL(PAGE)
  return {
    view,
    draw: async (picture) => {
      await loaded
      // Lossless: a JPEG shifts colours and takes the fringes off the letters, and the person sees the tab turn grey.
      const source = picture === null ? null : `data:image/png;base64,${picture.toPNG().toString('base64')}`
      await within(contents.executeJavaScript(`(${PAINT})(${JSON.stringify(source)})`), DRAW_MS)
    },
    focused: () => contents.isFocused(),
    end: () => contents.close(),
  }
}
