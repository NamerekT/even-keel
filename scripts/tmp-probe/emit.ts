// TEMPORARY (BTN-2690).
import { readFileSync } from 'node:fs'
import { notice } from './notice.js'

const [name, file] = process.argv.slice(2) as [string, string]
const text = readFileSync(file, 'utf8')
// The first pieces and the results at the end.
notice(name, text.length > 9_000 ? `${text.slice(0, 7_400)}\n[cut]\n${text.slice(-3_800)}` : text)
