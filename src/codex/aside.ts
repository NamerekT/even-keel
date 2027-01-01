// No imports: the rollout's reader takes this into the web type check, which holds no server types.

/** Ends the name a package server goes under when a `config.toml` Codex reads takes its own. */
export const ASIDE = '_even_keel'

/** A rollout's server name as the rest of Even Keel knows it. */
export function packageServerName(server: string): string {
  return server.endsWith(ASIDE) ? server.slice(0, -ASIDE.length) : server
}
