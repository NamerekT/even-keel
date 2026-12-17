export const STARTUP_NOTICES = {
  'config.notJson': (p: { file: string }) => `config: ${p.file} is not JSON`,
  'config.port': (p: { value: string }) => `config: EVEN_KEEL_PORT must be an integer in 1..65535, got ${p.value}`,
  'server.rebindFailed': (p: { address: string; current: string }) => `server: cannot listen on ${p.address} from .env, staying on ${p.current}`,
  'config.mcpPort': (p: { value: string }) => `config: EVEN_KEEL_MCP_PORT must be an integer in 1..65535, got ${p.value}`,
  'config.branch': (p: { where: string; value: string }) => `config: ${p.where} must be a branch name, got ${p.value}`,
  'config.changelogPath': (p: { where: string; value: string }) =>
    `config: ${p.where} must be a file path inside the repository, got ${p.value}`,
  'config.projects': () => 'config: projects must be a list of project records',
  'config.projectEntry': (p: { where: string }) => `config: ${p.where} must be an object with the project's id, key and repo`,
  'config.projectKey': (p: { where: string; value: string }) =>
    `config: ${p.where} must be a project key (a capital letter, then up to 4 capitals, digits or _), not ${p.value}`,
  'config.projectId': (p: { where: string }) => `config: ${p.where} must be the project's id; Even Keel writes one into an entry that has none`,
  'config.projectTwice': (p: { field: string; value: string; first: string; second: string }) =>
    `config: the ${p.field} ${p.value} is given twice, at ${p.first} and at ${p.second}`,
  'config.version': (p: { value: string }) => `config: version must be a whole number, not ${p.value}`,
  'storage.newer': (p: { file: string; version: number; known: number }) =>
    `storage: ${p.file} is from a newer version of Even Keel (schema ${p.version}, this one knows up to ${p.known})`,
  'storage.held': (p: { pid: number; file: string }) => `storage: process ${p.pid} holds the database in ${p.file}`,
  'storage.damaged': (p: { file: string }) => `storage: ${p.file} cannot be read, so nothing was migrated`,
  'storage.unknownProject': (p: { file: string; project: string }) =>
    `storage: ${p.file} names the project ${p.project}, which the config does not have, so nothing was migrated`,
  'storage.writeFailed': (p: { file: string }) => `storage: could not write ${p.file}; the files written before it are put back from their copies`,
  'storage.newerDatabase': (p: { file: string; version: number; known: number }) =>
    `storage: the database ${p.file} is from a newer version of Even Keel (schema ${p.version}, this one knows up to ${p.known})`,
  // The blocked page's own words for the two above (BTN-2019): no path, the command under the text.
  'storage.newerRolledBack': (p: { from: string; to: string; command: string; checkout: boolean }) =>
    `storage: the update to ${p.to} failed after ${p.to} had already moved the stored state on, and ${p.from}, brought back, cannot read it`,
  'storage.newerShown': (p: { version: number; known: number; to?: string; command?: string; checkout: boolean }) =>
    `storage: the stored state is from a newer version of Even Keel (schema ${p.version}, this one knows up to ${p.known})`,
  'storage.importFailed': (p: { file: string }) => `storage: could not move the state files into ${p.file}; no database was made and the files are as they were`,
  // The state database in a Postgres (BTN-2161); `server` is `host:port/name`.
  'storage.serverSettings': (p: { names: string }) => `storage: EVEN_KEEL_DB_HOST is set, but ${p.names} in .env is missing or wrong`,
  'storage.serverHeld': (p: { server: string }) => `storage: another Even Keel holds the database ${p.server}`,
  'storage.serverUnreachable': (p: { server: string }) => `storage: the database ${p.server} does not answer`,
  'storage.serverRefused': (p: { server: string }) => `storage: the server did not let Even Keel into the database ${p.server}`,
  'storage.serverOld': (p: { server: string; version: string; needed: string }) =>
    `storage: ${p.server} runs on Postgres ${p.version}, Even Keel needs ${p.needed} or newer`,
  'storage.serverEncoding': (p: { server: string; encoding: string }) => `storage: the database ${p.server} keeps text in ${p.encoding}, not in UTF8`,
  'storage.serverForeign': (p: { server: string; table: string }) =>
    `storage: the database ${p.server} is not Even Keel's: it has the table ${p.table}. Nothing was written to it`,
  'storage.notTransferred': (p: { server: string; file: string }) => `storage: the database ${p.server} is empty, and the state is still in ${p.file}`,
  'storage.serverLost': (p: { server: string }) =>
    `The connection to the database ${p.server} is lost; new changes wait in memory until it is back`,
  'storage.serverNotEmpty': (p: { server: string }) => `storage: the database ${p.server} already has tables; the state goes only into an empty one`,
  'storage.nothingToTransfer': (p: { file: string }) => `storage: there is no database in ${p.file}, nothing to move`,
  // The page's move into a Postgres (BTN-2163).
  'storage.moved': (p: { server: string }) => `The state is moved into the database ${p.server}; the old database on disk is kept and not read`,
  'storage.moveFailed': (p: { server: string }) => `storage: the state was not moved into the database ${p.server}; Even Keel runs on the database in its folder`,
  'storage.moveNoRestart': () => 'storage: Even Keel cannot restart itself here: no service manager runs it',
  'storage.otherServer': (p: { server: string }) => `storage: ${p.server} is another database than the one Even Keel runs on`,
  'storage.backByHand': () => 'storage: Even Keel goes back to its built-in database only by hand',
  'storage.backAfterMove': (p: { server: string }) => `storage: the state was moved into the database ${p.server}; the database on disk holds it as it was on the day of the move`,
}
