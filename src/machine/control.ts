import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { join } from 'node:path'
import type { RootAdded } from './roots.js'

/** Where the machine's service tells its command line how to reach it while it runs (BTN-2126). */
export const CONTROL_FILE = 'machine-control.json'
export const CONTROL_HEADER = 'x-even-keel-key'
export const FOLDERS_ROUTE = '/api/folders'

/** The port of the hooks' receiver on loopback and the key of this run: any process of the machine reaches the port. */
export interface Control {
  port: number
  key: string
}

export const newKey = (): string => randomBytes(32).toString('base64url')

export function writeControl(stateDir: string, control: Control): void {
  const path = join(stateDir, CONTROL_FILE)
  // A file left by an earlier run keeps its mode, so it goes first.
  rmSync(path, { force: true })
  writeFileSync(path, JSON.stringify(control), { mode: 0o600 })
}

export function removeControl(stateDir: string): void {
  rmSync(join(stateDir, CONTROL_FILE), { force: true })
}

export function readControl(stateDir: string): Control | undefined {
  try {
    const value = JSON.parse(readFileSync(join(stateDir, CONTROL_FILE), 'utf8')) as Partial<Control>
    return typeof value.port === 'number' && typeof value.key === 'string' ? { port: value.port, key: value.key } : undefined
  } catch {
    return undefined
  }
}

const ANSWER_MS = 15_000

/** Asks the running service to add the folder; rejects when it does not answer. */
export function askToAdd(control: Control, folder: string): Promise<RootAdded> {
  return new Promise((resolve, reject) => {
    const sent = httpRequest(
      { host: '127.0.0.1', port: control.port, method: 'POST', path: FOLDERS_ROUTE, headers: { [CONTROL_HEADER]: control.key, 'content-type': 'application/json' }, timeout: ANSWER_MS },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('error', reject)
        response.on('end', () => {
          if (response.statusCode !== 200) return reject(new Error(`the service answered ${response.statusCode}`))
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as RootAdded)
          } catch (error) {
            reject(error as Error)
          }
        })
      },
    )
    sent.on('timeout', () => sent.destroy(new Error('the service did not answer in time')))
    sent.on('error', reject)
    sent.end(JSON.stringify({ folder }))
  })
}
