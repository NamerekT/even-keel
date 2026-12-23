import { spawn } from 'node:child_process'
import { mkdtemp, open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { killTree } from './process.js'

export interface FileRun {
  env: NodeJS.ProcessEnv
  timeoutMs: number
  cwd?: string
}

/**
 * Runs a command with its stdout in a temporary file and gives what it wrote. For a CLI that exits without waiting for
 * its output: through a pipe, whatever this process was too busy to read in time is lost with exit code 0 (BTN-2107).
 */
export async function runToFile(bin: string, args: string[], options: FileRun): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'even-keel-output-'))
  try {
    const path = join(folder, 'stdout')
    const file = await open(path, 'w')
    try {
      await finished(bin, args, file.fd, options)
    } finally {
      await file.close()
    }
    return await readFile(path, 'utf8')
  } finally {
    // A child the command left behind may still hold the file on Windows: the answer matters more than the leftover.
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}

function finished(bin: string, args: string[], stdout: number, { env, timeoutMs, cwd }: FileRun): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: ['ignore', stdout, 'pipe'], windowsHide: true })
    const err: Buffer[] = []
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid !== undefined) void killTree(child.pid)
    }, timeoutMs)
    child.stderr!.on('data', (chunk: Buffer) => err.push(chunk))
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (timedOut) return reject(new Error(`timed out after ${timeoutMs} ms`))
      if (code === 0) return resolve()
      const tail = Buffer.concat(err).toString('utf8').trim().slice(-500)
      reject(new Error(`exited with ${code ?? signal}${tail === '' ? '' : `: ${tail}`}`))
    })
  })
}
