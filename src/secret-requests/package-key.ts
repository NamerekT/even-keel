import { keysOf, type KeyRules } from '../packages/keys.js'
import { current, enabledIn, type PackagesFile } from '../packages/model.js'
import { applySettings, placeholders } from '../packages/settings.js'

/** A secret's package key as the project's key pool takes it: the package's name in the catalog and the pool's variable. */
export interface PackageKey {
  package: string
  key: string
}

/**
 * The key a `secret_request` names for a package (BTN-2076, `docs/sessions/secrets.md`, "A package's key"), checked
 * before the card is shown: the package is on in the project and one of its current servers reads the key. `package` —
 * the catalog's name, a plugin's own name or a server's; `key` — the entry's `${…}` placeholder or its pool variable.
 * A string — why the request is refused, for the model.
 */
export function packageKeyOf(file: PackagesFile, rules: KeyRules, project: string, pkg: string, key: string): PackageKey | string {
  const on = Object.keys(file.packages).filter((name) => enabledIn(file, project, name))
  const name =
    on.find((each) => each === pkg) ??
    on.find((each) => file.packages[each]!.plugin?.name === pkg) ??
    on.find((each) => Object.keys(current(file.packages[each]!)?.servers ?? {}).includes(pkg))
  if (name === undefined) {
    const known = file.packages[pkg] !== undefined && file.packages[pkg].removed !== true
    return known
      ? `The package ${pkg} is off in this project: the user turns it on in the project's packages before its key can be asked for.`
      : `There is no package ${pkg} on in this project. Packages on: ${on.join(', ') || 'none'}.`
  }
  const record = file.packages[name]!
  const settings = { ...record.settings, ...file.projects[project]?.settings[name] }
  const read = new Map<string, string>()
  for (const [server, { entry }] of Object.entries(current(record)?.servers ?? {})) {
    const own = applySettings(entry, settings)
    const keys = keysOf(server, own, rules, {})
    for (const each of keys.names) read.set(each, each)
    for (const placeholder of placeholders(own)) read.set(placeholder, rules.aliases[placeholder] ?? placeholder)
  }
  const pool = read.get(key)
  if (pool === undefined) {
    const names = [...new Set(read.values())].sort()
    return names.length === 0
      ? `The package ${name} reads no key: its servers take none.`
      : `The package ${name} does not read the key ${key}. Its keys: ${names.join(', ')}.`
  }
  return { package: name, key: pool }
}
