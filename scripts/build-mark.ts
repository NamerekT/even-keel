/** The first and the last step of `npm run build` and `build:machine` (BTN-2439): `src/updates/build.ts`. */
import { beginBuild, endBuild } from '../src/updates/build.js'
import { headOf } from '../src/updates/checkout.js'

const root = process.cwd()
if (process.argv[2] === 'begin') beginBuild(root, await headOf(root))
else if (process.argv[2] === 'end') endBuild(root)
else {
  console.error('usage: tsx scripts/build-mark.ts begin|end')
  process.exit(2)
}
