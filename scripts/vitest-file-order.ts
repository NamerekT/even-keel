import { createHash } from 'node:crypto'
import { relative } from 'node:path'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

/** Whether the run's arguments ask for a random order of files, which `vitest.config.ts` then gives to {@link SeededFiles}. */
export function shufflesFiles(args: readonly string[]): boolean {
  return args.some(arg => arg === '--sequence.shuffle.files' || arg === '--sequence.shuffle.files=true')
}

/** The command that runs the files in the order of `seed` again, in one worker so that every file meets all those before it. */
export function repeatOrder(seed: number): string {
  return `npx vitest run --maxWorkers=1 --sequence.shuffle.files --sequence.seed=${seed}`
}

/**
 * A random order of the files that its seed repeats, on any machine and for any part of the files (docs/tests.md,
 * "Sharing a worker"). Vitest's own `RandomSequencer` does neither: it shuffles the files as the disk listed them, so one
 * seed gave another order on each run, and it mixes the isolated files with the shared ones, where each isolated file
 * ends a shared worker and with it the neighbours a leak needs.
 */
export class SeededFiles extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { root, sequence } = this.ctx.config
    const place = (file: TestSpecification) => createHash('sha1').update(`${sequence.seed}:${relative(root, file.moduleId).replaceAll('\\', '/')}`).digest('hex')
    return files
      .map(file => ({ file, shared: file.project.config.isolate ? 0 : 1, place: place(file) }))
      .sort((a, b) => a.shared - b.shared || (a.place < b.place ? -1 : 1))
      .map(({ file }) => file)
  }
}
