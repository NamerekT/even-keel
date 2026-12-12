import { currentConfig as migrated } from './migrations.js'

/** The migrated config without the launch profiles v42 gives every older file (BTN-2104): for the tests of other steps. */
export function currentConfig(raw: unknown): Record<string, unknown> {
  const { profiles: _profiles, profile: _profile, ...rest } = migrated(raw) as Record<string, unknown>
  return rest
}
