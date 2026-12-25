import type { ProcessEnv } from './orphans.js'

/**
 * A process of Git Bash (MSYS, and Cygwin it comes from) gets its environment past Windows, so its PEB shows no marks,
 * and it starts a program through a process that exits at once, so its `ParentProcessId` leads nowhere (BTN-2471). The
 * copy's own `/proc` knows both. Each copy sees only its own processes, so each one running is asked.
 */

/** What a copy's `bash` prints: only the variables `names` of each environment, since it holds secrets. No `"`, `\` or `$`: the line goes through PowerShell and the copy's own parser. */
export function msysArguments(names: readonly string[]): string {
  const read = `/usr/bin/grep -sazHE '^(${names.join('|')})=' /proc/[0-9]*/environ; /usr/bin/grep -sH . /proc/[0-9]*/winpid /proc/[0-9]*/ppid`
  return `--noprofile --norc -c "${read}"`
}

/** Starts every copy's reading beside the PEBs' (`$list` is the process list, `$msysArguments` the arguments). */
export const MSYS_START = `
$copies = @($list | ForEach-Object { try { if ($_.ExecutablePath) { [IO.Path]::GetDirectoryName($_.ExecutablePath) } } catch {} } | Sort-Object -Unique | Where-Object {
  [IO.File]::Exists([IO.Path]::Combine($_, 'bash.exe')) -and ([IO.File]::Exists([IO.Path]::Combine($_, 'msys-2.0.dll')) -or [IO.File]::Exists([IO.Path]::Combine($_, 'cygwin1.dll')))
})
$readings = @(foreach ($copy in $copies) {
  try {
    $start = New-Object System.Diagnostics.ProcessStartInfo -ArgumentList ([IO.Path]::Combine($copy, 'bash.exe')), $msysArguments
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $bash = [System.Diagnostics.Process]::Start($start)
    New-Object PSObject -Property @{ Copy = $copy; Bash = $bash; Output = $bash.StandardOutput.ReadToEndAsync() }
  } catch { "msys-failed\`t$copy\`t$($_.Exception.Message)" }
})
`

/** `msys <copy> <line of /proc>` lines, or `msys-failed <copy> <reason>`. */
export const MSYS_PRINT = `
foreach ($reading in $readings) {
  if ($reading -is [string]) { $reading; continue }
  if (-not $reading.Output.Wait(5000)) {
    try { $reading.Bash.Kill() } catch {}
    "msys-failed\`t$($reading.Copy)\`tno answer in 5 s"
    continue
  }
  foreach ($line in ($reading.Output.Result -split '[\\0\\r\\n]')) { if ($line -ne '') { "msys\`t$($reading.Copy)\`t$line" } }
}
`

interface MsysProcess {
  winpid?: number
  ppid?: string
  env: string[]
}

/** The copies' processes by `<copy> <their own pid>`. */
function parseMsys(text: string): Map<string, MsysProcess> {
  const found = new Map<string, MsysProcess>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^msys\t([^\t]*)\t\/proc\/(\d+)\/(environ|winpid|ppid):(.*)$/.exec(line)
    if (match === null) continue
    const [, copy, pid, file, value] = match as unknown as [string, string, string, string, string]
    const key = `${copy}\t${pid}`
    const each = found.get(key) ?? { env: [] }
    found.set(key, each)
    if (file === 'environ') each.env.push(value)
    else if (/^\d+$/.test(value)) {
      if (file === 'winpid') each.winpid = Number(value)
      else each.ppid = `${copy}\t${value}`
    }
  }
  return found
}

export function msysFailures(text: string): string[] {
  return [...text.matchAll(/^msys-failed\t([^\t\r\n]*)\t([^\r\n]*)/gm)].map(([, copy, reason]) => `${copy}: ${reason}`)
}

/** The Windows table with the marks and the parents the copies know. */
export function withMsys(table: ProcessEnv[], text: string): ProcessEnv[] {
  const processes = parseMsys(text)
  const rows = new Map(table.map((row) => [row.pid, row]))
  const known = new Map([...processes.values()].flatMap((each) => (each.winpid === undefined ? [] : [[each.winpid, each] as const])))
  return table.map((row) => {
    const own = known.get(row.pid)
    if (own === undefined) return row
    const parent = rows.get(processes.get(own.ppid ?? '')?.winpid ?? -1)
    // A parent that became another program by `exec` has a younger Windows process than its children.
    const older = parent !== undefined && parent.pid !== row.pid && !(parent.startedAt !== undefined && row.startedAt !== undefined && parent.startedAt > row.startedAt)
    return { ...row, ...(older ? { ppid: parent.pid } : {}), env: [...new Set([...(row.env ?? []), ...own.env])] }
  })
}
