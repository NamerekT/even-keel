import { writeFile } from 'node:fs/promises'

/**
 * The last step of a plugin's `setup` under OpenCode 2: the file named in its `loaded` option tells Even Keel the plugin
 * is in place (`../plugins.ts`). OpenCode sets a plugin up again when its config changes, long after the check has
 * removed the folder, so a failed write is no error: at the start a missing file stops the turn anyway.
 */
export async function markLoaded(options: { loaded?: unknown } | undefined): Promise<void> {
  if (typeof options?.loaded === 'string') await writeFile(options.loaded, '').catch(() => {})
}
