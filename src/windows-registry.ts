// Reading a string value of the Windows registry (EKR-214). `reg query` prints in the console's code page, and under
// 437 a non-Latin letter of a user's folder is a question mark, lost for good; `reg export` writes UTF-16LE whatever
// the code page, so a value is read from an export of its key into a temporary file.
import { execFile, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface RegistryValue {
  /** A `REG_EXPAND_SZ`, whose `%VAR%`s are the reader's to expand. */
  expand: boolean
  value: string
}

const unescape = (text: string) => text.replace(/\\(.)/g, '$1')

/** The `REG_SZ` or `REG_EXPAND_SZ` value `name` of the first key of a `reg export` file; `null` — none, or another type. */
export function exportedValueOf(file: Buffer, name: string): RegistryValue | null {
  const text = file.toString('utf16le').replace(/^﻿/, '').replace(/,\\\r?\n\s*/g, ',')
  const wanted = name.toLowerCase()
  let keys = 0
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('[')) {
      if (++keys > 1) return null
      continue
    }
    const match = /^"((?:[^"\\]|\\.)*)"=(?:"((?:[^"\\]|\\.)*)"|hex\(2\):([0-9a-fA-F,]*))\s*$/.exec(line)
    if (match === null || unescape(match[1]!).toLowerCase() !== wanted) continue
    if (match[2] !== undefined) return { expand: false, value: unescape(match[2]) }
    const bytes = Buffer.from(match[3]!.split(',').filter(Boolean).map((byte) => parseInt(byte, 16)))
    return { expand: true, value: bytes.toString('utf16le').replace(/\0+$/, '') }
  }
  return null
}

const exportFile = () => join(tmpdir(), `even-keel-${randomUUID()}.reg`)

/** The string value `name` of `key`; `null` — no such key or value, or no `reg.exe`. */
export function readRegistryValue(key: string, name: string): RegistryValue | null {
  const file = exportFile()
  try {
    const result = spawnSync('reg.exe', ['export', key, file, '/y'], { stdio: 'ignore', windowsHide: true })
    return result.status === 0 ? exportedValueOf(readFileSync(file), name) : null
  } finally {
    rmSync(file, { force: true })
  }
}

/** `readRegistryValue` without blocking, given up after `timeoutMs`. */
export async function readRegistryValueAsync(key: string, name: string, timeoutMs: number): Promise<RegistryValue | null> {
  const file = exportFile()
  try {
    const exported = await new Promise<boolean>((resolve) => {
      execFile('reg.exe', ['export', key, file, '/y'], { windowsHide: true, timeout: timeoutMs }, (error) => resolve(error === null))
    })
    return exported ? exportedValueOf(await readFile(file), name) : null
  } finally {
    await rm(file, { force: true })
  }
}
