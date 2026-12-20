import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { compareVersions } from '../../agent/latest.js'
import { fetchNpmPackage } from '../../agent/npm.js'
import type { SdkOptions } from './types.js'

const PACKAGE = '@anthropic-ai/claude-agent-sdk'
const MODULE = 'sdk.mjs'
/** The first CLI that reads its settings from the initialize request; an older one exits at startup (`sdk.d.ts` 0.3.350). */
const SETTINGS_OVER_STDIN = '2.1.327'
/** The same for its MCP servers. */
const MCP_SERVERS_OVER_STDIN = '2.1.326'

/**
 * The SDK build that goes with a CLI version: the SDK `0.3.N` is released with the CLI `2.1.N` and talks the protocol
 * of that CLI. `null` — no such pair is known, and the session runs on `--bg`.
 */
export function sdkVersionOf(cli: string): string | null {
  const match = /^2\.1\.(\d+)$/.exec(cli.trim())
  return match === null ? null : `0.3.${match[1]}`
}

/**
 * How a session on the CLI `cli` gets its settings (BTN-2181): over stdin, off the command line, which other users of the
 * machine can read. `null` — a CLI of an unknown version, which gets `--settings`, as every version takes it.
 */
export function settingsDeliveryOf(cli: string | null): NonNullable<SdkOptions['settingsDelivery']> {
  return deliveryFrom(SETTINGS_OVER_STDIN, cli)
}

/** How a session on the CLI `cli` gets its MCP servers (BTN-2194): as `settingsDeliveryOf`, with `--mcp-config` for an older or unknown CLI. */
export function mcpServersDeliveryOf(cli: string | null): NonNullable<SdkOptions['mcpServersDelivery']> {
  return deliveryFrom(MCP_SERVERS_OVER_STDIN, cli)
}

function deliveryFrom(first: string, cli: string | null): 'argv' | 'initialize' {
  return cli !== null && compareVersions(cli, first) >= 0 ? 'initialize' : 'argv'
}

/** The module of the SDK unpacked into `folder`. */
export function sdkModuleIn(folder: string): string {
  return join(folder, MODULE)
}

/**
 * Downloads the SDK's npm package of `version` into `into`, checked against the registry's sha512. Only the package
 * itself: its optional platform packages carry a CLI of their own (~340 MB), and the session runs on Even Keel's copy.
 */
export async function fetchSdk(version: string, into: string, progress?: import('../../agent/download.js').DownloadProgress): Promise<void> {
  await fetchNpmPackage(PACKAGE, version, into, progress)
  if (!existsSync(sdkModuleIn(into))) throw new Error(`${PACKAGE}@${version} has no ${MODULE}`)
}
