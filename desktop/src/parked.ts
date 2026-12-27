import { BaseWindow, type WebContentsView } from 'electron'

/** Past the edge of any screen: a window there is drawn as one in sight, a hidden one is not. */
const AWAY = -20_000

interface Size {
  width: number
  height: number
}

export interface Parked {
  /** The window that holds the view. */
  window: BaseWindow
  resize(size: Size): void
  end(): void
}

/**
 * Keeps a view drawn while nobody looks at it (`docs/browser/app.md`, "Out of sight"): without a window that shows it
 * Chromium draws nothing, and a picture of its page never comes. A window a view: of two in one only the upper is drawn.
 */
export function park(view: WebContentsView, { width, height }: Size): Parked {
  const window = new BaseWindow({ x: AWAY, y: AWAY, width, height, show: false, frame: false, skipTaskbar: true, focusable: false, hasShadow: false, resizable: false })
  window.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width, height })
  view.setVisible(true)
  window.showInactive()
  // A system may bring a new window onto a screen.
  window.setPosition(AWAY, AWAY)
  return {
    window,
    resize: ({ width, height }) => {
      if (window.isDestroyed()) return
      window.setBounds({ x: AWAY, y: AWAY, width, height })
      view.setBounds({ x: 0, y: 0, width, height })
    },
    end: () => {
      if (window.isDestroyed()) return
      window.contentView.removeChildView(view)
      window.destroy()
    },
  }
}
