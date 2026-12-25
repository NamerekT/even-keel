import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { msysArguments, msysFailures, MSYS_PRINT, MSYS_START, withMsys } from './msys-marks.js'
import type { ProcessEnv } from './orphans.js'

const run = promisify(execFile)
const LIST_TIMEOUT_MS = 15_000
const LIST_BYTES = 32 * 1024 * 1024

/**
 * Windows gives another process's environment only through its PEB: the block's address is in the process parameters,
 * at offsets that are the same in every 64-bit Windows (x64 and ARM64). A process of another user or an elevated one is
 * not opened and stays without marks. C# 5 only: Windows PowerShell compiles it with the compiler of .NET Framework.
 */
export const READER = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Marks {
  [StructLayout(LayoutKind.Sequential)] struct Region {
    public IntPtr Base; public IntPtr Allocation; public uint AllocationProtect; public uint Partition;
    public IntPtr Size; public uint State; public uint Protect; public uint Type; public uint Padding;
  }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr process, IntPtr at, byte[] into, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr process, IntPtr at, out Region region, IntPtr size);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, [Out] IntPtr[] info, int size, out int needed);
  const int Largest = 4 * 1024 * 1024;
  static byte[] Read(IntPtr process, long at, long size) {
    var bytes = new byte[size];
    IntPtr read;
    return ReadProcessMemory(process, new IntPtr(at), bytes, new IntPtr(size), out read) && read.ToInt64() == size ? bytes : null;
  }
  static long Pointer(IntPtr process, long at) {
    var bytes = Read(process, at, 8);
    return bytes == null ? 0 : BitConverter.ToInt64(bytes, 0);
  }
  public static string[] Of(int pid, string[] names) {
    var found = new List<string>();
    IntPtr process = OpenProcess(0x0410, false, pid);
    if (process == IntPtr.Zero) return found.ToArray();
    try {
      var info = new IntPtr[6];
      int needed;
      if (NtQueryInformationProcess(process, 0, info, 48, out needed) != 0 || info[1] == IntPtr.Zero) return found.ToArray();
      long parameters = Pointer(process, info[1].ToInt64() + 0x20);
      long block = parameters == 0 ? 0 : Pointer(process, parameters + 0x80);
      Region region;
      if (block == 0 || VirtualQueryEx(process, new IntPtr(block), out region, new IntPtr(48)) == IntPtr.Zero) return found.ToArray();
      var bytes = Read(process, block, Math.Min(Largest, region.Base.ToInt64() + region.Size.ToInt64() - block));
      if (bytes == null) return found.ToArray();
      foreach (var line in Encoding.Unicode.GetString(bytes).Split('\\0')) {
        if (line == "") break;
        foreach (var name in names) if (line.StartsWith(name + "=", StringComparison.OrdinalIgnoreCase)) found.Add(name + line.Substring(name.Length));
      }
      return found.ToArray();
    } finally { CloseHandle(process); }
  }
}
`

/**
 * `<pid> <ppid> <created, ms> <name> [NAME=value …]` lines, tab-separated, then what the copies of Git Bash say. Only the
 * marks: an environment holds secrets.
 */
export const SCRIPT = `
$ErrorActionPreference = 'Stop'
if ([IntPtr]::Size -ne 8) { throw 'a 64-bit PowerShell is needed' }
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$msysArguments = $env:EVEN_KEEL_MSYS_ARGUMENTS
$list = @(Get-CimInstance Win32_Process)
${MSYS_START}
Add-Type -TypeDefinition @'
${READER}
'@
$names = $env:EVEN_KEEL_MARK_NAMES -split ' '
$list | ForEach-Object {
  $start = ''; try { $start = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } catch {}
  (@($_.ProcessId, $_.ParentProcessId, $start, $_.Name) + [Marks]::Of($_.ProcessId, $names)) -join "\`t"
}
${MSYS_PRINT}
`

/** Every process with those of the variables `names` its environment holds. */
export async function windowsTable(names: readonly string[], log: (line: string) => void = console.log): Promise<ProcessEnv[]> {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
    timeout: LIST_TIMEOUT_MS,
    maxBuffer: LIST_BYTES,
    windowsHide: true,
    env: { ...process.env, EVEN_KEEL_MARK_NAMES: names.join(' '), EVEN_KEEL_MSYS_ARGUMENTS: msysArguments(names) },
  })
  for (const failure of msysFailures(stdout)) log(`sessions: the session marks of Git Bash's processes could not be read, ${failure}`)
  return withMsys(parseWindowsTable(stdout), stdout)
}

export function parseWindowsTable(text: string): ProcessEnv[] {
  return text.split(/\r?\n/).flatMap((line): ProcessEnv[] => {
    const [pid, ppid, startedAt, command, ...env] = line.split('\t')
    if (command === undefined || !/^\d+$/.test(pid!) || !/^\d+$/.test(ppid!)) return []
    return [{ pid: Number(pid), ppid: Number(ppid), ...(startedAt === '' ? {} : { startedAt: Number(startedAt) }), command, env }]
  })
}
