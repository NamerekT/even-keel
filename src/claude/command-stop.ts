import { execFile } from 'node:child_process'
import { readdir, readFile, readlink, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { signal, signalable } from '../agent/process.js'
import { Steps } from '../diagnostics/steps.js'
import { commandProcesses, type CommandOutput, type CommandProcess, type CommandSnapshot, type CommandTarget } from './command-processes.js'
import { isAlive } from './tree.js'

const run = promisify(execFile)
const LIST_TIMEOUT_MS = 15_000
const LIST_BYTES = 32 * 1024 * 1024
/** How long a command gets to end by SIGTERM before SIGKILL, and a killed one to leave the process table. */
const GONE_MS = 2_000
const OUTPUT = '.output'

export interface CommandStop {
  /** `ended` — the command was over before the stop; `unclear` — its processes cannot be told apart, nothing was killed. */
  outcome: 'stopped' | 'ended' | 'unclear'
  /** The end of what the shell started, and the kill of whatever outlived the first one; never rejects. */
  swept: Promise<void>
}

/**
 * Stops one shell command of the live session whose CLI is `pid`, the session going on (BTN-2129,
 * `docs/chain/background.md`, "Stopping one command"). Answers once the command's shell is gone: the CLI goes on from
 * there, and the rest ends in `swept` (BTN-2146). Throws when the processes cannot be listed or the shell survives the
 * kill. `steps` takes the time of what the answer waited for.
 */
export async function stopCommand(
  session: { sessionId: string; pid: number },
  target: CommandTarget,
  log: (line: string) => void,
  steps = new Steps(),
  base = tmpdir(),
): Promise<CommandStop> {
  const nothing = { swept: Promise.resolve() }
  const snapshot = await steps.time('the processes', async () => snapshotOf(await outputsOf(session.sessionId, base)))
  const found = commandProcesses(snapshot, session.pid, target)
  if (found === 'ended' || found === 'unclear') return { outcome: found, ...nothing }
  const output = snapshot.outputs.find(({ holders }) => holders.includes(found.root))!
  const after = new Steps()
  const killing = kill(found.pids, after)
  await steps.time("the shell's end", () => goneOrGivenUp(found.root, killing))
  if (isAlive(found.root)) throw new Error(`the command's shell ${found.root} is still running`)
  return { outcome: 'stopped', swept: killing.then(() => sweep(session, base, output.id, found.pids, log, after)) }
}

/**
 * The command lines of what runs of the session's background commands `ids`, by id; one that ended, or whose processes
 * cannot be told apart, is left out. Kills nothing. Throws when the processes cannot be listed.
 */
export async function backgroundLines(session: { sessionId: string; pid: number }, ids: readonly string[], base = tmpdir()): Promise<Map<string, string[]>> {
  const snapshot = await snapshotOf(await outputsOf(session.sessionId, base))
  const commands = new Map(snapshot.processes.map(({ pid, command }) => [pid, command]))
  const lines = new Map<string, string[]>()
  for (const id of ids) {
    const found = commandProcesses(snapshot, session.pid, { background: id })
    if (typeof found === 'object') lines.set(id, found.pids.flatMap((pid) => commands.get(pid) ?? []))
  }
  return lines
}

/** What the command started between the listing and the kill, and what ignored SIGTERM. */
async function sweep(session: { sessionId: string; pid: number }, base: string, id: string, killed: number[], log: (line: string) => void, steps: Steps): Promise<void> {
  try {
    const { processes, outputs } = await steps.time('the second look', async () => snapshotOf(await outputsOf(session.sessionId, base)))
    log(`sessions: ${session.sessionId}: after the stopped command ${id}: ${steps}`)
    const elsewhere = new Set(outputs.filter((each) => each.id !== id).flatMap(({ holders }) => holders))
    const left = new Set((outputs.find((each) => each.id === id)?.holders ?? []).filter((pid) => signalable(pid) && !elsewhere.has(pid)))
    // A pid on the killed list that lives again belongs to someone else's new process.
    const dead = new Set(killed.filter((pid) => !processes.some((each) => each.pid === pid)))
    for (const { pid, ppid } of processes) if (dead.has(ppid)) left.add(pid)
    for (const pid of left) for (const child of processes) if (child.ppid === pid) left.add(child.pid)
    left.delete(session.pid)
    if (left.size === 0) return
    await kill([...left])
    log(`sessions: ${session.sessionId}: ${left.size} process(es) of the stopped command ${id} outlived it and were killed`)
  } catch (error) {
    log(`sessions: ${session.sessionId}: what the stopped command ${id} left could not be looked up: ${(error as Error).message}`)
  }
}

/** The shells first, all in one go; resolves once they are gone or had their time. */
async function kill(pids: number[], steps = new Steps()): Promise<void> {
  await steps.time('the kill', async () => {
    if (process.platform !== 'win32') return signalAll(pids, 'SIGTERM')
    // A pid that is gone already makes taskkill exit with an error while it kills the rest.
    await run('taskkill', ['/F', ...pids.flatMap((pid) => ['/PID', String(pid)])], { windowsHide: true }).catch(() => {})
  })
  await steps.time('the end of the rest', async () => {
    if ((await gone(pids)) || process.platform === 'win32') return
    signalAll(pids, 'SIGKILL')
    await gone(pids)
  })
}

/** Waits for one of the processes being killed, no longer than the whole kill takes. */
async function goneOrGivenUp(pid: number, killing: Promise<void>): Promise<void> {
  let over = false
  void killing.then(() => (over = true))
  while (!over && isAlive(pid)) await delay(50)
}

function signalAll(pids: number[], name: NodeJS.Signals): void {
  for (const pid of pids) signal(pid, name)
}

async function gone(pids: number[]): Promise<boolean> {
  for (const until = Date.now() + GONE_MS; Date.now() < until; await delay(50)) if (!pids.some(isAlive)) return true
  return !pids.some(isAlive)
}

/**
 * The session's output files. The CLI keeps them under its temp folder: `claude/<hash>/<session>/tasks` on Windows,
 * `claude-<uid>/…` elsewhere. A foreground command's file lives only while the command runs.
 */
async function outputsOf(sessionId: string, base: string): Promise<string[]> {
  const roots = (await names(base)).filter((name) => name === 'claude' || /^claude-\d+$/.test(name))
  const files: string[] = []
  for (const root of roots) {
    for (const place of await names(join(base, root))) {
      const tasks = join(base, root, place, sessionId, 'tasks')
      files.push(...(await names(tasks)).filter((name) => name.endsWith(OUTPUT)).map((name) => join(tasks, name)))
    }
  }
  return files
}

const names = (dir: string): Promise<string[]> => readdir(dir).catch(() => [])

async function snapshotOf(files: string[]): Promise<CommandSnapshot> {
  const { processes, holders } = await (process.platform === 'win32' ? onWindows(files) : process.platform === 'linux' ? onLinux(files) : onMac(files))
  const outputs = await Promise.all(
    files.map(async (path): Promise<CommandOutput> => ({ id: basename(path, OUTPUT), size: await stat(path).then(({ size }) => size, () => 0), holders: holders.get(path) ?? [] })),
  )
  return { processes, outputs }
}

interface Listed {
  processes: CommandProcess[]
  holders: Map<string, number[]>
}

/**
 * Restart Manager names every process that has a file open, which no other call of Windows does without elevation.
 * `H <file index> <pid>` lines, then `P <pid> <ppid> <created, ms> <command line>`.
 */
const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Holders {
  [StructLayout(LayoutKind.Sequential)] struct Unique { public int Pid; public System.Runtime.InteropServices.ComTypes.FILETIME Start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info {
    public Unique Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Type; public uint Status; public uint Session;
    [MarshalAs(UnmanagedType.Bool)] public bool Restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint handle, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint handle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint handle, uint files, string[] names, uint apps, IntPtr a, uint services, IntPtr s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] Info[] infos, ref uint reasons);
  public static int[] Of(string file) {
    uint handle;
    Check(RmStartSession(out handle, 0, new StringBuilder(64)));
    try {
      Check(RmRegisterResources(handle, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero));
      for (uint size = 32; ; size *= 4) {
        uint needed, count = size, reasons = 0;
        var infos = new Info[size];
        int code = RmGetList(handle, out needed, ref count, infos, ref reasons);
        if (code == 234 && size < 8192) continue;
        Check(code);
        var pids = new List<int>();
        for (int i = 0; i < count; i++) pids.Add(infos[i].Process.Pid);
        return pids.ToArray();
      }
    } finally { RmEndSession(handle); }
  }
  static void Check(int code) { if (code != 0) throw new Exception("Restart Manager error " + code); }
}
'@
$files = @($env:EVEN_KEEL_OUTPUTS -split '\\|' | Where-Object { $_ -ne '' })
for ($i = 0; $i -lt $files.Count; $i++) {
  if (-not [IO.File]::Exists($files[$i])) { continue }
  foreach ($holder in [Holders]::Of($files[$i])) { "H $i $holder" }
}
Get-CimInstance Win32_Process | ForEach-Object {
  $start = ''; try { $start = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } catch {}
  'P {0} {1} {2} {3}' -f $_.ProcessId, $_.ParentProcessId, $start, ("" + $_.CommandLine -replace '\\s+', ' ')
}
`

async function onWindows(files: string[]): Promise<Listed> {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT], {
    timeout: LIST_TIMEOUT_MS,
    maxBuffer: LIST_BYTES,
    windowsHide: true,
    // A path holds no "|" on Windows.
    env: { ...process.env, EVEN_KEEL_OUTPUTS: files.join('|') },
  })
  const processes: CommandProcess[] = []
  const holders = new Map<string, number[]>()
  for (const line of stdout.split(/\r?\n/)) {
    const held = /^H (\d+) (\d+)$/.exec(line)
    if (held !== null) holders.set(files[Number(held[1])]!, [...(holders.get(files[Number(held[1])]!) ?? []), Number(held[2])])
    const row = /^P (\d+) (\d+) (\d*) (.*)$/.exec(line)
    if (row !== null) processes.push({ pid: Number(row[1]), ppid: Number(row[2]), ...(row[3] === '' ? {} : { startedAt: Number(row[3]) }), command: row[4]! })
  }
  return { processes, holders }
}

async function psTable(): Promise<CommandProcess[]> {
  const { stdout } = await run('ps', ['-A', '-ww', '-o', 'pid=', '-o', 'ppid=', '-o', 'command='], { timeout: LIST_TIMEOUT_MS, maxBuffer: LIST_BYTES })
  return stdout.split('\n').flatMap((line) => {
    const row = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line)
    return row === null ? [] : [{ pid: Number(row[1]), ppid: Number(row[2]), command: row[3]! }]
  })
}

/** Only holders that write count: a `tail -f` of the output is not the command. */
async function onLinux(files: string[]): Promise<Listed> {
  const processes = await psTable()
  const holders = new Map<string, number[]>(files.map((file) => [file, []]))
  await Promise.all(
    processes.map(async ({ pid }) => {
      for (const fd of await names(`/proc/${pid}/fd`)) {
        const held = holders.get(await readlink(`/proc/${pid}/fd/${fd}`).catch(() => ''))
        if (held === undefined || held.includes(pid)) continue
        const flags = /^flags:\s*(\d+)/m.exec(await readFile(`/proc/${pid}/fdinfo/${fd}`, 'utf8').catch(() => ''))?.[1]
        if (flags === undefined || (parseInt(flags, 8) & 3) !== 0) held.push(pid)
      }
    }),
  )
  return { processes, holders }
}

async function onMac(files: string[]): Promise<Listed> {
  const holders = new Map<string, number[]>()
  await Promise.all(
    files.map(async (file) => {
      // Exits with 1 when nobody holds the file. `p<pid>`, then `a<access>` of each descriptor.
      const { stdout } = await run('lsof', ['-F', 'pa', '--', file], { timeout: LIST_TIMEOUT_MS }).catch((error: { code?: unknown; stdout?: string }) => {
        if (error.code === 1) return { stdout: error.stdout ?? '' }
        throw error
      })
      const writers = new Set<number>()
      let pid = 0
      for (const line of stdout.split('\n')) {
        if (line.startsWith('p')) pid = Number(line.slice(1))
        else if (line === 'aw' || line === 'au') writers.add(pid)
      }
      holders.set(file, [...writers])
    }),
  )
  return { processes: await psTable(), holders }
}
