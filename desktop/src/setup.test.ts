import { describe, expect, it } from 'vitest'
import type { Here, NodeHere } from './here.js'
import { tidyOutput, type Ran } from './run.js'
import { LocalSetup, nodeFailureOf, type SetupDeps, type SetupView } from './setup.js'

const URL_HERE = 'http://127.0.0.1:4747'
const NODE = 'C:\\Program Files\\nodejs\\node.exe'
const NPM = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js'
const FOUND: NodeHere = { node: { path: NODE, npm: NPM }, old: null }
const MODULES = 'C:\\Users\\john\\AppData\\Roaming\\npm\\node_modules'
const CLI = `${MODULES}\\even-keel\\dist\\src\\cli.js`

interface World {
  here?: Here
  /** The answers of `node`, one a call; the last one stays. */
  nodes?: NodeHere[]
  winget?: boolean
  /** What a command whose line has the key ends with, one a call; the last one stays. */
  ran?: Record<string, Partial<Ran>[]>
  answers?: boolean[]
  /** Whether the connection goes away during the download, one a try: npm then hangs until it is stopped. */
  lost?: boolean[]
}

function setup({ here = { kind: 'none' }, nodes = [FOUND], winget = true, ran = {}, answers = [true], lost = [false] }: World = {}) {
  const [commands, seen, ready] = [[] as string[], [] as SetupView[], [] as string[]]
  const next = <T>(list: T[]): T => (list.length > 1 ? list.shift()! : list[0]!)
  let hangs = false
  const deps: SetupDeps = {
    here: async () => here,
    url: () => URL_HERE,
    node: async () => next(nodes),
    winget: () => winget,
    lost: async () => (hangs = next(lost)),
    run: async (command, heard, { stop } = {}) => {
      const line = command.join(' ')
      commands.push(line)
      if (stop !== undefined && hangs) await new Promise((resolve) => stop.addEventListener('abort', resolve))
      if (stop?.aborted) return { code: null, output: '' }
      const key = Object.keys(ran).find((each) => line.includes(each))
      const answer = { code: 0, output: line.includes(' root ') ? `${MODULES}\r\n` : '', ...(key === undefined ? {} : next(ran[key]!)) }
      heard(answer.output)
      return answer
    },
    answers: async () => next(answers),
  }
  const local = new LocalSetup(deps, () => seen.push(local.view), (url) => ready.push(url))
  const steps = () => seen.flatMap((view) => (view.at === 'steps' && view.failure === null ? [view.now] : [])).filter((step, at, all) => step !== all[at - 1])
  return { local, commands, ready, steps }
}

describe('LocalSetup', () => {
  it('installs the package and the service with the Node.js there is, then hands the page over', async () => {
    const { local, commands, ready, steps } = setup()
    await local.begin()
    expect(commands).toEqual([`${NODE} ${NPM} install --global even-keel@latest --no-audit --no-fund`, `${NODE} ${NPM} root --global`, `${NODE} ${CLI} install`])
    expect(steps()).toEqual(['package', 'service', 'page'])
    expect(ready).toEqual([URL_HERE])
  })

  it('asks before it installs Node.js, and touches nothing until then', async () => {
    const { local, commands } = setup({ nodes: [{ node: null, old: '20.11.0' }] })
    await local.begin()
    expect(local.view).toEqual({ at: 'node', old: '20.11.0', winget: true })
    expect(commands).toEqual([])
  })

  it('goes on with the Node.js winget has installed', async () => {
    const { local, commands, ready, steps } = setup({ nodes: [{ node: null, old: null }, { node: null, old: null }, FOUND] })
    await local.begin()
    await local.installNode()
    expect(commands[0]).toContain('winget install --id OpenJS.NodeJS.LTS -e')
    expect(steps()).toEqual(['node', 'package', 'service', 'page'])
    expect(ready).toEqual([URL_HERE])
  })

  it('takes a Node.js installed by hand in the meantime instead of asking winget again', async () => {
    const { local, commands, ready } = setup({ nodes: [{ node: null, old: null }, { node: null, old: null }, { node: null, old: null }, FOUND], ran: { winget: [{ code: 0x8a15010c }] } })
    await local.begin()
    await local.installNode()
    expect(local.view).toMatchObject({ at: 'steps', now: 'node', failure: 'refused' })
    await local.retry()
    expect(commands.filter((line) => line.startsWith('winget'))).toHaveLength(1)
    expect(ready).toEqual([URL_HERE])
  })

  it('looks again for a Node.js on "Check again"', async () => {
    const { local, ready } = setup({ nodes: [{ node: null, old: null }, FOUND], winget: false })
    await local.begin()
    expect(local.view).toEqual({ at: 'node', old: null, winget: false })
    await local.begin()
    expect(ready).toEqual([URL_HERE])
  })

  it('goes on from the step that failed', async () => {
    const { local, commands, ready } = setup({ ran: { 'cli.js install': [{ code: 0 }, { code: 1, output: 'csc failed' }, { code: 0 }] } })
    await local.begin()
    expect(local.view).toMatchObject({ at: 'steps', now: 'service', failure: 'service', output: 'csc failed' })
    expect(ready).toEqual([])
    commands.length = 0
    await local.retry()
    expect(commands).toEqual([`${NODE} ${NPM} root --global`, `${NODE} ${CLI} install`])
    expect(ready).toEqual([URL_HERE])
  })

  it('tells a lost connection from another failure of npm', async () => {
    const lost = setup({ ran: { '--no-fund': [{ code: 1, output: 'npm error code ENOTFOUND\nnpm error network request failed' }] } })
    await lost.local.begin()
    expect(lost.local.view).toMatchObject({ now: 'package', failure: 'offline' })
    const full = setup({ ran: { '--no-fund': [{ code: 1, output: 'npm error code ENOSPC' }] } })
    await full.local.begin()
    expect(full.local.view).toMatchObject({ now: 'package', failure: 'package' })
  })

  it('stops a download that hangs once the connection is lost, and tries again from there', async () => {
    const { local, commands, ready } = setup({ lost: [true, false] })
    await local.begin()
    expect(local.view).toMatchObject({ now: 'package', failure: 'offline' })
    expect(commands).toHaveLength(1)
    await local.retry()
    expect(ready).toEqual([URL_HERE])
  })

  it('does not install a second Even Keel: opens the one there is', async () => {
    const { local, commands, ready } = setup({ here: { kind: 'hub', url: 'http://127.0.0.1:5000', start: ['EvenKeel.exe', '--start'] } })
    await local.begin()
    expect(local.view).toMatchObject({ at: 'hub' })
    await local.openHub()
    expect(commands).toEqual([])
    expect(ready).toEqual(['http://127.0.0.1:5000'])
  })

  it('starts the one there is when it does not answer', async () => {
    const { local, commands, ready } = setup({ here: { kind: 'hub', url: URL_HERE, start: ['EvenKeel.exe', '--start'] }, answers: [false, true] })
    await local.begin()
    await local.openHub()
    expect(commands).toEqual(['EvenKeel.exe --start'])
    expect(ready).toEqual([URL_HERE])
  })

  it('leaves a machine of another hub and a taken port alone', async () => {
    for (const here of [{ kind: 'machine', hub: 'box.example.com' }, { kind: 'taken', port: 4747 }] as const) {
      const { local, commands } = setup({ here })
      await local.begin()
      expect(local.view.at).toBe(here.kind)
      expect(commands).toEqual([])
    }
  })

  it('does one thing at a time: a second press changes nothing', async () => {
    const { local, commands } = setup()
    await Promise.all([local.begin(), local.begin(), local.retry()])
    expect(commands.filter((line) => line.endsWith('cli.js install'))).toHaveLength(1)
  })
})

describe('nodeFailureOf', () => {
  it('reads the codes of winget', () => {
    expect(nodeFailureOf({ code: 0x8a15010c, output: '' })).toBe('refused')
    expect(nodeFailureOf({ code: 0x8a150049, output: 'Installer failed with exit code: 1602' })).toBe('refused')
    expect(nodeFailureOf({ code: 0x80072ee7, output: '' })).toBe('offline')
    expect(nodeFailureOf({ code: 0x8a150008, output: '' })).toBe('offline')
    expect(nodeFailureOf({ code: 0x8a150109, output: '' })).toBe('restart')
    expect(nodeFailureOf({ code: 0x8a150049, output: 'Installer failed with exit code: 1603' })).toBe('node')
    expect(nodeFailureOf({ code: null, output: 'spawn winget ENOENT' })).toBe('node')
    // Installed, or there already, and yet not found.
    for (const code of [0, 0x8a15002b, 0x8a150061]) expect(nodeFailureOf({ code, output: '' })).toBe('nodeHidden')
  })
})

describe('tidyOutput', () => {
  it('keeps the last state of a line drawn over and drops colours and blank lines', () => {
    expect(tidyOutput('\u001b[32mFound\u001b[0m Node.js\r\n\r\n  -  \r  10%\r  100%\r\ndone')).toBe('Found Node.js\n  100%\ndone')
  })
})
