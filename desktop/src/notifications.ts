import type { AppAnswer, AppNotification } from '../../web/src/desktop/bridge.js'

export interface ToastOptions {
  /** The tag of the system's notification: a new one of the same takes its place. */
  id: string
  title: string
  body: string
  silent: boolean
  timeoutType: 'default' | 'never'
  actions: { type: 'button'; text: string }[]
}

export interface ToastEvents {
  click(): void
  action(index: number): void
  close(reason: 'userCanceled' | 'applicationHidden' | 'timedOut' | undefined): void
}

export interface Toast {
  close(): void
}

export interface NotificationDeps<From> {
  show(options: ToastOptions, events: ToastEvents): Toast
  /** Takes the system's notification of the tag off, one of an earlier run too; only macOS can. */
  remove(tag: string): void
  /** A window of the app is in front, with the hub's page in it. */
  inFront(): boolean
  /** `from` — the page that asked for the notification. */
  answer(from: From, answer: AppAnswer): void
  /** Something of an earlier run was pressed: only the app itself can open. */
  openApp(): void
  now?(): number
}

interface Shown {
  toast: Toast
  notification: AppNotification
  /** The person closed it; Windows keeps it in its notification centre. */
  dismissed: boolean
  answer(kind: 'open' | 'action', action?: string | null): void
}

/** Two windows of the app get the same push within a moment. */
const TWICE_MS = 10_000

/** The hub's pushes as the system's notifications, by the rules of the service worker (`web/public/sw.js`). */
export class AppNotifications<From> {
  private readonly shown = new Map<string, Shown>()
  /** Every tag of this run. */
  private readonly known = new Set<string>()
  private readonly recent = new Map<string, number>()
  private untagged = 0
  private readonly run = Date.now().toString(36)

  constructor(private readonly deps: NotificationDeps<From>) {}

  notify(from: From, asked: AppNotification): void {
    if (typeof asked?.title !== 'string' || typeof asked.body !== 'string' || !Array.isArray(asked.buttons) || this.seen(asked)) return
    const notification = asked
    const { tag, silent } = notification
    if (this.deps.inFront()) {
      if (silent && tag !== null) this.drop(tag)
      return
    }
    // The person closed it, or it is from an earlier run: "Answered" would only bring it back.
    if (silent && tag !== null && this.shown.get(tag)?.dismissed !== false) return this.drop(tag)
    const key = tag ?? `untagged-${this.run}-${++this.untagged}`
    const current = () => this.shown.get(key)?.notification === notification
    const answer: Shown['answer'] = (kind, action = null) => {
      if (!current()) return
      this.shown.delete(key)
      this.deps.answer(from, { kind, action, notification })
    }
    const toast = this.deps.show(
      {
        id: key,
        title: notification.title,
        body: notification.body,
        silent,
        timeoutType: notification.urgent && !silent ? 'never' : 'default',
        actions: notification.buttons.map(({ title }) => ({ type: 'button', text: title })),
      },
      {
        click: () => answer('open'),
        action: (index) => answer('action', notification.buttons[index]?.action ?? 'open'),
        // One that timed out waits in the system's list: a click there still comes.
        close: (reason) => {
          const shown = this.shown.get(key)
          if (reason !== 'userCanceled' || shown?.notification !== notification || shown.dismissed) return
          shown.dismissed = true
          this.deps.answer(from, { kind: 'dismiss', action: null, notification })
        },
      },
    )
    this.shown.set(key, { toast, notification, dismissed: false, answer })
    this.known.add(key)
  }

  /**
   * What was pressed in Windows' notification centre, where a closed notification goes on waiting: the toast itself
   * tells nothing by then. The same press on a toast still on the screen comes both ways and counts once.
   */
  activated(tag: string | null, action: number | null): void {
    const shown = tag === null ? undefined : this.shown.get(tag)
    if (shown !== undefined) shown.answer(action === null ? 'open' : 'action', action === null ? null : (shown.notification.buttons[action]?.action ?? 'open'))
    else if (tag === null || !this.known.has(tag)) this.deps.openApp()
  }

  /** What the page in sight takes off: the closed events' notifications, and every word of one that closed. */
  clear(tags: readonly string[]): void {
    const closed = new Set(tags)
    for (const [tag, { notification }] of [...this.shown]) if (closed.has(tag) || notification.silent) this.drop(tag)
  }

  /** The app is quitting: a button pressed later would lead nowhere. */
  clearAll(): void {
    for (const tag of [...this.shown.keys()]) this.drop(tag)
  }

  private drop(tag: string): void {
    const shown = this.shown.get(tag)
    this.shown.delete(tag)
    shown?.toast.close()
    this.deps.remove(tag)
  }

  private seen(notification: AppNotification): boolean {
    const now = this.deps.now?.() ?? Date.now()
    for (const [key, at] of this.recent) if (now - at > TWICE_MS) this.recent.delete(key)
    const key = JSON.stringify([notification.tag, notification.at, notification.title, notification.body, notification.silent])
    if (this.recent.has(key)) return true
    this.recent.set(key, now)
    return false
  }
}
