import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TokenOutcome } from '../account/login-run.js'
import { TerminalScreen } from '../terminal-screen.js'
import { ptyAvailable, readSetupToken, runSetupToken } from './setup-token.js'

const LINK = 'https://claude.ai/oauth/authorize?IYNTfakeStateAndChallengeOfTheSignIn0000'
const TOKEN = `sk-ant-oat01-${'Ab3_-'.repeat(19)}`

// The CLI 2.1.358 under Windows's ConPTY (BTN-2562), its link, token and code replaced by fakes.
const ASKING =
  '\u001b[?25l\u001b[2J\u001b[m\u001b[H\u001b]0;claude\u0007\u001b[38;2;215;119;87mWelcome\u001b[1Cto\u001b[1CClaude\u001b[1CCode\u001b[m\r\n' +
  "\u001b[21;2HBrowser didn't open?\u001b[1CUse the URL\u001b[1Cbelow\u001b[1Cto\u001b[1Csign\u001b[1Cin\u001b[1C(c to copy)" +
  `\u001b]8;id=u-1;${LINK}\u001b\\\u001b[22;1H${LINK}\u001b[m\u001b]8;;\u001b\\\u001b[24;2HPaste\u001b[1Ccode\u001b[1Chere\u001b[1Cif\u001b[1Cprompted\u001b[25;2H>`
const ISSUED =
  '\u001b[20;2HFinishing sign-i\u001b[1C…\u001b[1C\u001b[K\r\n\u001b[K\r\n\u001b[K\r\n' +
  '\u001b[2J\u001b[H \u001b[38;2;78;186;101m✔ Long-lived authentication token created\u001b[m\u001b[23;1H Your OAuth token (valid for 1 year):' +
  `\u001b[38;2;255;193;7m\u001b[25;2H${TOKEN}\u001b[m\u001b[27;1H \u001b[38;2;168;168;168mStore this token securely. You won't be able to see it again.\u001b[m` +
  '\u001b[29;1H Use this token by setting: export CLAUDE_CODE_OAUTH_TOKEN=<token>\u001b[31;1H You can revoke it later at https://claude.ai/settings/claude-code'
const REFUSED =
  "\u001b[20;2H\u001b[38;2;255;107;128m✘\u001b[1COAuth error: That code wasn't accepted. Sign in again to get a new code.\u001b[38;2;177;185;249m\u001b[22;2HPress\u001b[1mEnter\u001b[22m to\u001b[1Cretry\u001b[m"

const screen = (output: string) => new TerminalScreen().write(output).text()

describe('readSetupToken', () => {
  it('takes the sign-in link once the CLI has printed past it', () => {
    expect(readSetupToken(screen(ASKING))).toEqual({ url: LINK, token: null, refusal: null })
    expect(readSetupToken(screen(ASKING.slice(0, ASKING.lastIndexOf(LINK) + 40))).url).toBeNull()
  })

  it('takes the token alone, not what follows it, and no other link', () => {
    expect(readSetupToken(screen(ASKING + ISSUED))).toEqual({ url: null, token: TOKEN, refusal: null })
  })

  it("takes the CLI's refusal of a code", () => {
    expect(readSetupToken(screen(ASKING + REFUSED)).refusal).toBe("That code wasn't accepted. Sign in again to get a new code.")
  })
})

/** Stands in for `claude setup-token`: the link, a code from the terminal, then the token or a refusal. */
const CLI = `
import { createInterface } from 'node:readline'
process.stdout.write('Use the URL below:\\r\\n${LINK}\\r\\n\\r\\nPaste code here if prompted > ')
createInterface({ input: process.stdin }).once('line', (code) => {
  if (code.trim() !== 'good#code') {
    process.stdout.write('\\r\\n OAuth error: Invalid code.\\r\\n\\r\\n Press Enter to retry')
    setInterval(() => {}, 1000)
    return
  }
  process.stdout.write('\\r\\n Your OAuth token (valid for 1 year):\\r\\n\\r\\n ${TOKEN}\\r\\n\\r\\n Store this token securely.\\r\\n')
  process.exit(0)
})
`

describe('runSetupToken', () => {
  let folder: string | undefined
  afterEach(() => {
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    folder = undefined
  })

  async function run(code: string): Promise<{ urls: string[]; outcome: TokenOutcome }> {
    folder = mkdtempSync(join(tmpdir(), 'even-keel-setup-token-'))
    const script = join(folder, 'cli.mjs')
    writeFileSync(script, CLI)
    const urls: string[] = []
    const outcome = await new Promise<TokenOutcome>((resolve) => {
      const child = runSetupToken(process.execPath, [script], { cwd: tmpdir(), env: process.env }, {
        url: (url) => {
          urls.push(url)
          child.stdin.write(`${code}\n`)
        },
        end: resolve,
      })
    })
    return { urls, outcome }
  }

  it('is available where the tests run', () => expect(ptyAvailable()).toBe(true))

  it('passes the code to the CLI and gives the token it prints', async () => {
    expect(await run('good#code')).toEqual({ urls: [LINK], outcome: { token: TOKEN } })
  }, 30_000)

  it('ends on a refused code, which the CLI would wait on for good', async () => {
    expect((await run('wrong')).outcome).toEqual({ refusal: 'Invalid code.' })
  }, 30_000)
})
