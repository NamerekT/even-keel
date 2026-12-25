// The Windows service `EvenKeel` that `service/install.ps1` registers (EKR-219). Its command line is read from the
// registry, not `sc.exe qc`: that prints in the console's code page, where a non-Latin letter of the root is lost.
import { readRegistryValue } from './windows-registry.js'

export const SERVICE_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\EvenKeel'

/** The root `install.ps1` put after the exe in `"<exe>" "<root>" "<node>" ["<data>"]`; `null` — another command line. */
export function serviceRootOf(imagePath: string): string | null {
  return argsOf(imagePath)?.[1] ?? null
}

/** The folder of its `.env` and state: the package's data folder, a checkout's own. */
export function serviceHomeOf(imagePath: string): string | null {
  const args = argsOf(imagePath)
  return args?.[3] ?? args?.[1] ?? null
}

function argsOf(imagePath: string): string[] | null {
  const args = [...imagePath.matchAll(/"([^"]*)"/g)].map((match) => match[1]!)
  return args.length >= 3 ? args : null
}

/** The service's command line, its `ImagePath`; `null` — not installed. Needs no administrator. */
export function windowsService(): string | null {
  return readRegistryValue(SERVICE_KEY, 'ImagePath')?.value ?? null
}
