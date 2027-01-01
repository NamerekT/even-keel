/**
 * The processes that hold a task's folder when its commands before start run (BTN-2799, `docs/chain/worktrees.md`,
 * "Processes left in the folder"). Windows only: there a running program's file cannot be removed.
 */
import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import { HOLDERS } from '../claude/restart-manager.js'
import { killLeftovers, type ProcessRef } from '../claude/tree.js'
import { processStartedAt } from '../codex/process.js'
import { isInside } from '../paths.js'
import { isLive, type AgentEntry } from './agents.js'
import { killFound, livePids, treesIn, type ProcessRow } from './orphans.js'
import type { FolderProcesses, Holders } from './setup.js'

const run = promisify(execFile)
const LIST_TIMEOUT_MS = 15_000
const LIST_BYTES = 32 * 1024 * 1024

export interface FolderProcess extends ProcessRow {
  /** The file of its program; absent when Windows does not give it (another user's, an elevated one). */
  exe?: string
  /** The command line. It may hold secrets: never logged. */
  line?: string
}

export interface FolderProcessesDeps {
  folder: string
  task: string
  /** The machine's sessions; `null` before their first read. */
  agents: () => readonly AgentEntry[] | null
  platform?: NodeJS.Platform
  scan?: () => Promise<FolderProcess[]>
  /** The processes that have one of the files open. */
  holdersOf?: (files: string[]) => Promise<number[]>
  kill?: (processes: ProcessRef[]) => Promise<void>
  log?: (line: string) => void
  now?: () => number
  self?: number
}

export function folderProcesses(deps: FolderProcessesDeps): FolderProcesses | undefined {
  const { folder, task, agents, platform = process.platform, scan = listProcesses, holdersOf = openedBy, kill = killLeftovers, log = console.log, now = Date.now, self = process.pid } = deps
  if (platform !== 'win32') return undefined
  const inFolder = (path: string) => isInside(path, folder, platform)
  return {
    // A program that runs from the folder is the task's whoever started it; one that only names it may be an editor.
    clear: async () => {
      const sessions = agents()
      if (sessions === null || sessions.some((each) => isLive(each) && inFolder(each.cwd))) return
      const find = async () => treesIn(await scan(), ({ exe }) => (exe !== undefined && inFolder(exe) ? folder : undefined), self, livePids(sessions, []))
      await killFound(find, {
        kill,
        startedAt: processStartedAt,
        log,
        now,
        failed: (reason) => `setup: ${task}: looking for processes left running from the folder failed: ${reason}`,
        killed: ({ pid, command }) => `setup: ${task}: killed the process ${pid} (${command}) left running from the folder ${folder}`,
      })
    },
    holders: async (output) => {
      const files = busyPaths(output)
      if (files === null) return null
      try {
        const table = (await scan()).filter(({ pid }) => pid !== self)
        const opened = new Set(files.length === 0 ? [] : await holdersOf(files))
        const holding = table.filter(({ pid }) => opened.has(pid))
        const found: Holders = holding.length > 0 ? { by: 'file', names: holding.map(named) } : { by: 'folder', names: table.filter(({ line }) => line !== undefined && mentions(line, folder)).map(named) }
        return found.names.length === 0 ? null : found
      } catch (error) {
        log(`setup: ${task}: who holds the busy files could not be looked up: ${error instanceof Error ? error.message : String(error)}`)
        return null
      }
    },
  }
}

const BUSY = /\b(?:EPERM|EBUSY|EACCES|ENOTEMPTY)\b|being used by another process/i

/** The files a failed command's output calls busy, quoted full paths; `null` — it failed for something else. */
export function busyPaths(output: string): string[] | null {
  if (!BUSY.test(output)) return null
  const quoted = output.matchAll(/'([A-Za-z]:\\[^'\r\n]+)'|"([A-Za-z]:\\[^"\r\n]+)"/g)
  // Node prints an error's `path` with its backslashes doubled.
  return [...new Set([...quoted].map(([, single, double]) => win32.normalize((single ?? double)!)))]
}

/** Whether a command line names the folder, in Windows's spelling or Git Bash's `/c/…`. */
function mentions(line: string, folder: string): boolean {
  const plain = (text: string) => text.replaceAll('\\', '/').toLowerCase()
  const windows = plain(folder).replace(/\/+$/, '')
  const msys = windows.replace(/^([a-z]):/, '/$1')
  return [windows, msys].some((each) => plain(line).split(each).slice(1).some((after) => after === '' || /^[/"'\s;]/.test(after)))
}

function named({ pid, command, startedAt }: FolderProcess): string {
  const two = (part: number) => String(part).padStart(2, '0')
  const at = startedAt === undefined ? undefined : new Date(startedAt)
  const since = at === undefined ? '' : `, ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
  return `${command} (pid ${pid}${since})`
}

const LIST_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Get-CimInstance Win32_Process | ForEach-Object {
  $start = ''; try { $start = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } catch {}
  @($_.ProcessId, $_.ParentProcessId, $start, $_.Name, $_.ExecutablePath, ($_.CommandLine -replace '\\s+', ' ')) -join "\`t"
}
`

const HOLDERS_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${HOLDERS}
'@
$env:EVEN_KEEL_FILES -split '\\|' | Where-Object { $_ -ne '' -and [IO.File]::Exists($_) } | ForEach-Object { [Holders]::Of($_) }
`

const powershell = async (script: string, env = process.env): Promise<string> =>
  (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: LIST_TIMEOUT_MS, maxBuffer: LIST_BYTES, windowsHide: true, env })).stdout

async function listProcesses(): Promise<FolderProcess[]> {
  return parseListing(await powershell(LIST_SCRIPT))
}

export function parseListing(text: string): FolderProcess[] {
  return text.split(/\r?\n/).flatMap((row): FolderProcess[] => {
    const [pid, ppid, startedAt, command, exe, line] = row.split('\t')
    if (command === undefined || !/^\d+$/.test(pid!) || !/^\d+$/.test(ppid!)) return []
    return [{ pid: Number(pid), ppid: Number(ppid), ...(startedAt === '' ? {} : { startedAt: Number(startedAt) }), command, ...(exe ? { exe } : {}), ...(line ? { line } : {}) }]
  })
}

async function openedBy(files: string[]): Promise<number[]> {
  // A path holds no "|" on Windows.
  const out = await powershell(HOLDERS_SCRIPT, { ...process.env, EVEN_KEEL_FILES: files.join('|') })
  return out.split(/\r?\n/).filter((line) => /^\d+$/.test(line)).map(Number)
}
