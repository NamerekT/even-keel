import { FORGES } from './en-values.js'
import type { NoticeAdvice } from './notice.js'

/**
 * What to do about a message, apart from what happened (BTN-1149): a chain of causes shows one advice, the deepest
 * notice's that has one, so a wrapper's is only for a cause without its own. A code not here says it all in its text.
 */
export const ADVICE = {
  'chain.unchangedNotChecked': () => 'answer its session from the chat, or skip the task',
  'chain.unchangedNotCompleted': () => 'move it there yourself and resume the chain, or skip the task',
  'review.notOpened': () => 'fix access and press Resume, answer its session from the chat, or skip the task',
  'review.notCompleted': () => 'move it there yourself and resume the chain, or skip the task',
  'landing.refused': () => "fix what git names and press Resume to land it again, or push main yourself",
  // A commit on main is exactly what the roll-back drops (BTN-1964): the advice never sends the edit there.
  'landing.notReset': (p) => `take the edit git names out of the working copy (git stash) or commit it to a branch of its own, not ${p.main}, then press Resume`,
  'landing.foreign': (p) =>
    `move them to a branch of their own and off ${p.main}, or merge the remote's ${p.main} and push it yourself, then press Resume`,
  'landing.exhausted': () => "answer its session from the chat to give it three more rounds, merge main by hand, or skip the task",
  // The mark is the session's and its new one opens the pull request with no Resume, which only rereads the same path (EKR-118).
  'review.noNote': (p) => (p.reason === undefined ? undefined : 'answer its session from the chat to write it under .temp/ and mark again: the chain goes on by itself'),
  'review.noBranch': () => "check out the task's branch there and press Resume, or skip the task",
  'review.dirty': () => 'commit or remove them and press Resume, answer its session from the chat, or skip the task',
  'review.gitFailed': () => 'fix what git names and press Resume, or skip the task',
  'review.outsiderFiles': (p) =>
    p.pull ? 'look at its diff, then push the branch and open its pull request yourself, or skip the task' : 'look at its diff, then merge the branch yourself, or skip the task',
  'review.notReady': () => 'fix that and the chain goes on by itself within a minute, or turn PR mode off',
  'review.noToken': (p) => `add a ${FORGES[p.kind]} profile for its host`,
  'accept.notChecked': () => 'try again in a moment',
  'accept.notCompleted': () => 'try again, or close it in the tracker yourself',
  'landing.notClosed': () => 'try again, or close it in the tracker yourself',
  'task.relabelFailed': () => "check the tracker profile's permission to edit issues and labels, then try again",
  'task.answerFailed': () => 'try again',
  'task.answerKept': () => 'press the button again',
  'codex.hooksUntrusted': () => 'update Even Keel, or for now run the task on another provider',
  'codex.serverTaken': () => 'remove or rename that entry, then press Resume',
  'copilot.binaryMissing': () => "set Copilot's CLI version to Checked in Settings → Providers and models, then resume the chain",
  'chain.currentFirst': () => 'drop the task below it',
  'chain.noTrackerMcp': () => 'turn on a package with it or the description, and the chain goes on by itself',
  'changelog.unnoticed': () => 'if a task does change something for users, say what in its closing comment and press "Write again"',
  'storage.newer': () => 'put back its *.bak copy or update Even Keel',
  'storage.held': () => 'wait for it to finish or close the other Even Keel instance',
  'storage.newerDatabase': () => 'update Even Keel',
  'storage.serverSettings': () => 'fix it in the database form below, or go back to the built-in database there',
  'storage.serverHeld': () => 'stop the other one; this one starts by itself after that',
  'storage.serverUnreachable': () => 'check that Postgres runs, or fix the address in the database form',
  'storage.serverRefused': () => 'fix the name of the database, the user or the password in the database form',
  'storage.serverOld': () => 'update Postgres or name another server in the database form',
  'storage.serverEncoding': () => 'create the database with the encoding UTF8',
  'storage.serverForeign': () => 'create an empty database for Even Keel and name it in the database form',
  'storage.notTransferred': () =>
    "run npm run storage -- to-postgres in Even Keel's folder, or remove EVEN_KEEL_DB_HOST from .env to stay on the old one",
  'storage.serverLost': () => 'check that Postgres runs; do not stop Even Keel until then, or the waiting changes are gone',
  'storage.serverNotEmpty': () => 'name an empty database',
  'storage.moveFailed': () => 'see why below, fix it and press "Check and move" in Settings → State database again',
  'storage.moveNoRestart': () => 'move the state by hand, as the guide\'s page "The state in your own Postgres" says',
  'storage.otherServer': () => 'change only the address, the user or the password of the same database; another database takes the state by hand',
  'storage.backByHand': () => 'make a copy with npm run storage -- backup, put it in place of state/even-keel and remove EVEN_KEEL_DB_HOST from .env, as the guide says',
  'storage.backAfterMove': () => 'fix the address of the database instead, or go back through a copy as the guide says',
  'storage.newerRolledBack': (p) =>
    p.checkout ? `bring ${p.to} back: run the commands below in Even Keel's folder, then start the service` : `bring ${p.to} back from a terminal with the command below`,
  'storage.newerShown': (p) => {
    if (p.command === undefined) return "update Even Keel's folder to its latest release tag, run npm ci and npm run build, then start the service"
    const version = p.to === undefined ? 'its latest version' : `${p.to} or later`
    return p.checkout
      ? `update Even Keel to ${version}: run the commands below in its folder, then start the service`
      : `update Even Keel to ${version} from a terminal with the command below`
  },
  'link.buffered': () => "turn the proxy's buffering off for the hub's address",
  'machines.buffered': () => "turn that proxy's buffering off for the hub's address for machines",
  'link.token': () => 'connect the machine again with a new token from the hub',
  'link.version': () => 'update the older of the two',
  'link.tooLarge': () => "the machine's log names its largest parts; send that line to the developers",
  'machine.commandFailed': () => 'see the log of the machine, then resume the chain',
  'machine.commandRefused': () => "check the project's folder in its settings, then resume the chain",
  'machine.commandInterrupted': (p: { command: string }) => (p.command.startsWith('chats.') ? 'try it again' : 'check what the task has on the machine, then resume the chain'),
  'machine.commandUndelivered': () => "check that machine's connection and its version of Even Keel, then try again",
  'machine.away': () => 'connect the machine again, then resume the chain',
  'packages.port': () => "set another EVEN_KEEL_MCP_PORT in Even Keel's .env",
  'packages.marketplaceCliMissing': () => 'install it, then add the marketplace again on Accounts',
} satisfies NoticeAdvice
