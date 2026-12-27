/**
 * Where the processes of this machine work and what they were started with: working folders and command lines, one
 * string each. Windows gives no working folder of another process here; it refuses to remove that folder and the files
 * held open in it by itself.
 */
import { execFile } from 'node:child_process'
import { readdir, readFile, readlink } from 'node:fs/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const LIST = { timeout: 30_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }

export async function processPlaces(): Promise<string[]> {
  if (process.platform === 'linux') return fromProc()
  if (process.platform === 'win32') {
    const script = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'
    return lines((await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], LIST)).stdout)
  }
  const commands = lines((await run('ps', ['-axww', '-o', 'command='], LIST)).stdout)
  // `lsof` exits 1 when a process would not answer, its output still holding the rest.
  const folders = await run('lsof', ['-a', '-d', 'cwd', '-Fn'], LIST).then(
    ({ stdout }) => stdout,
    (error: Error & { stdout?: string }) => {
      if (!error.stdout) throw error
      return error.stdout
    },
  )
  return [...commands, ...lines(folders).flatMap((line) => (line.startsWith('n') ? [line.slice(1)] : []))]
}

/** Another user's process shows no working folder: its session is not Even Keel's. */
async function fromProc(): Promise<string[]> {
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name))
  const places = await Promise.all(
    pids.map(async (pid) => {
      const [folder, command] = await Promise.all([
        readlink(`/proc/${pid}/cwd`).catch(() => ''),
        readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => ''),
      ])
      return [folder, ...command.split('\0')]
    }),
  )
  return places.flat().filter((place) => place !== '')
}

const lines = (text: string): string[] => text.split(/\r?\n/).filter((line) => line !== '')
