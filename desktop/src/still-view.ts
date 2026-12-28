import { WebContentsView } from 'electron'
import { within } from '../../src/browser/wait.js'
import type { StillView } from './still.js'

/** What the still is waited for at most: a window nobody sees draws nothing. */
const DRAW_MS = 500
const QUALITY = 95
const PAGE = 'data:text/html,<body style="margin:0;overflow:hidden"><img alt="" style="display:block;width:100vw;height:100vh">'
const PAINT = `async (src) => {
  const image = document.querySelector('img')
  if (src === null) image.removeAttribute('src')
  else {
    image.src = src
    await image.decode()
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
      const source = picture === null ? null : `data:image/jpeg;base64,${picture.toJPEG(QUALITY).toString('base64')}`
      await within(contents.executeJavaScript(`(${PAINT})(${JSON.stringify(source)})`), DRAW_MS)
    },
    focused: () => contents.isFocused(),
    end: () => contents.close(),
  }
}
