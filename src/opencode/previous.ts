import { basename, join } from 'node:path'
import { compareVersions, newestIn } from '../agent/latest.js'
import type { TurnRegistry } from '../codex/turns.js'
import { openCodeBinaryIn } from './release.js'
import { majorOf } from './version.js'

/**
 * Even Keel's copy of 1.x that stays after the move to OpenCode 2 (BTN-2329): a session begun on 1.x is finished on it,
 * and the copy goes with the last of them. Nothing is stored about it: it is the newest 1.x folder of `dirs`, the
 * folders of the checked and of the newest version.
 */
export class PreviousCopy {
  constructor(
    private readonly dirs: string[],
    private readonly registry: Pick<TurnRegistry, 'unfinished'>,
  ) {}

  path(): string | undefined {
    const folder = this.folder()
    return folder === undefined ? undefined : openCodeBinaryIn(folder)
  }

  /** `PinnedCliOptions.keep` of both folders. */
  keeps(folder: string): boolean {
    return folder === this.folder() && this.registry.unfinished().some(({ major = 1 }) => major < 2)
  }

  private folder(): string | undefined {
    return this.dirs
      .flatMap((dir) => {
        const version = newestIn(dir, openCodeBinaryIn, (name) => majorOf(name) === 1)
        return version === null ? [] : [join(dir, version)]
      })
      .sort((a, b) => compareVersions(basename(a), basename(b)))
      .at(-1)
  }
}
