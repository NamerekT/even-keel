import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import type * as Pty from '@lydell/node-pty'
import { loginTail, type TokenEvents, type TokenProcess } from '../account/login-run.js'
import { loginUrls } from '../account/model.js'
import { TerminalScreen } from '../terminal-screen.js'

// `claude setup-token` driven by Even Keel (BTN-2562): it prints nothing without a terminal, so it runs under a
// pseudo-terminal. Its output holds the token and stays here: never logged, never shown.

/** Wide and tall enough that neither the link nor the token wraps and nothing scrolls away. */
const SIZE = { cols: 1000, rows: 200 }
/** Enter goes apart from the code: in one write the CLI's input takes them for a paste and submits nothing. */
const ENTER_DELAY_MS = 500
/** The terminal's last output may arrive after the process's exit. */
const DRAIN_MS = 200

let loaded: typeof Pty | null | undefined

/** The optional package with the pseudo-terminal, loaded only here; null — none for this system, the page offers the paste. */
function pty(): typeof Pty | null {
  if (loaded !== undefined) return loaded
  try {
    loaded = createRequire(import.meta.url)('@lydell/node-pty') as typeof Pty
  } catch {
    loaded = null
  }
  return loaded
}

export function ptyAvailable(): boolean {
  return pty() !== null
}

/** What the CLI's screen holds: the sign-in link once printed whole, the token, the refusal of a code. */
export function readSetupToken(screen: string): { url: string | null; token: string | null; refusal: string | null } {
  // Whole once something follows it: the output comes in chunks that cut a line anywhere.
  const printed = screen.slice(0, screen.trimEnd().lastIndexOf('\n') + 1)
  const url = loginUrls(printed).find((each) => each.includes('/oauth/authorize')) ?? null
  const token = screen.match(/sk-ant-oat\d\d-[A-Za-z0-9_-]{20,}/)?.[0] ?? null
  const refusal = /OAuth error:\s*(.+)/.exec(screen)?.[1]
  return { url, token, refusal: refusal === undefined ? null : loginTail(refusal) }
}

export function runSetupToken(file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }, events: TokenEvents): TokenProcess {
  const terminal = pty()
  if (terminal === null) throw new Error('no pseudo-terminal for this system')
  const child = terminal.spawn(file, args, { ...SIZE, name: 'xterm-256color', cwd: options.cwd, env: options.env as Record<string, string> })
  const screen = new TerminalScreen()
  const emitter = new EventEmitter()
  let over = false
  let linked = false
  let enter: NodeJS.Timeout | undefined
  const run: TokenProcess = {
    // No pid: `stopLogin` then only asks `kill`, which ends the terminal with all in it.
    pid: undefined,
    exitCode: null,
    signalCode: null,
    stdin: {
      write: (text) => {
        if (run.exitCode !== null) return
        child.write(text.replace(/[\r\n]+$/, ''))
        enter = setTimeout(() => run.exitCode === null && child.write('\r'), ENTER_DELAY_MS)
      },
    },
    kill: () => {
      over = true
      clearTimeout(enter)
      if (run.exitCode !== null) return
      try {
        child.kill()
      } catch {
        // It ended between the check and the call.
      }
    },
    once: (event, listener) => emitter.once(event, listener),
  }
  const link = () => {
    const { url } = readSetupToken(screen.text())
    if (linked || url === null) return
    linked = true
    events.url(url)
  }
  child.onData((data) => {
    screen.write(data)
    if (over) return
    const { refusal } = readSetupToken(screen.text())
    if (refusal === null) return link()
    // The CLI waits for an Enter to try again: this run is over.
    run.kill()
    events.end({ refusal })
  })
  child.onExit(({ exitCode }) => {
    run.exitCode = exitCode
    clearTimeout(enter)
    emitter.emit('exit')
    setTimeout(() => {
      if (over) return
      over = true
      const { token, refusal } = readSetupToken(screen.text())
      events.end(token === null ? { refusal } : { token })
    }, DRAIN_MS)
  })
  return run
}
