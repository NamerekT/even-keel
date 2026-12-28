import type { Queryable } from './database.js'

/**
 * Single values of the service's own state, `service_state` (BTN-199): `updates.dismissed` — the version whose toast the
 * user closed; `config.imported` — when the first start looked for `even-keel.config.json` to import;
 * `profiles.imported` — when the first start made tracker profiles of the trackers' variables of `.env` (BTN-200);
 * `profiles.forgejo.imported` — when the first start made Forgejo profiles of `FORGEJO_TOKEN` (BTN-201);
 * `intake` — the GitHub issues taken into the projects' trackers and not closed yet (`IntakeEntry[]`, BTN-262);
 * `cliCheck.history` — per agent, the automatic CLI check's last lookup, versions tried and last result (`CheckHistory`, BTN-569);
 * `notices.dismissed` — the page's "Got it" marks, a banner's id to the stamp it was closed at (BTN-759, `withDismissed`);
 * `eventLog.memory` — what the event log saw last, so a restart writes nothing that held before it (`EventMemory`, BTN-350);
 * `cli.downloaded` — the providers whose checked CLI copy was once downloaded with consent (`string[]`, BTN-1175);
 * `machines.certificate` — the hub's certificate and key for machines (`HubCertificate`, BTN-988, `hubIdentity`);
 * `machines.own` — the id of the machine this installation itself is (BTN-1216, `ownMachine`);
 * `machines.keySalt` — the salt of the hub's fingerprints of account keys (`string`, EKR-159, `hubKeySalt`);
 * `memory.transferred` — the projects whose `memory_records` went into their memory folder on the hub (`string[]`, BTN-1646);
 * `memory.folders` — by machine, its folders outside the projects' pools bound to their memory (`MemoryFolder[]`, BTN-1648);
 * `config.own` — the machines whose `settings.json` and `CLAUDE.md` stay out of the configuration's sync (`string[]`, BTN-1745);
 * `machines.accountLinks` — by machine, the hub's account folder → the machine's linked to it by hand (`AccountLinks`, EKR-170);
 * `machines.runLevels` — by machine elsewhere, its own launch level and its projects' there (`RunLevelStore`, BTN-2106);
 * `notify.secrets` — a notification channel's id to its secrets: a bot's token, a webhook's address (BTN-123);
 * `notify.held` — the notifications held over the quiet hours for the digest (`HeldEvent[]`, BTN-123);
 * `notify.actions` — the actions notifications offered and not done yet (`IssuedAction[]`, BTN-123);
 * `notify.telegram` — the Telegram bots' next update by channel and their messages with buttons (`TelegramStore`, BTN-2034);
 * `notify.pushed` — the Web Push and ntfy notifications to replace or clear once their event is closed (`PushedRecord[]`, BTN-2060);
 * `secrets.runKey` — the secret the sessions' launch keys of `ek-secret` are signed with (`string`, BTN-2077, `hubRunKey`);
 * `profiles.pending` — the settings the launch profiles replaced, put aside by step 95 for the next start
 * (`SettingRow[]`, BTN-2104, `movePendingProfiles`);
 * `profiles.seeded` — when a new install got its first launch profiles, one per agent found (BTN-2104, `starterProfiles`);
 * `reports.alive` — when the hub last looked at the reports and when it was off lately (`Alive`, BTN-2430);
 * `projects.order` — the projects as the person dragged them, by id (`string[]`, BTN-2528, `orderProjects`);
 * `projects.folders` — the person's folders of them (`ProjectFolder[]`, BTN-2660, `keptFolders`).
 */
export type StateName =
  | 'updates.dismissed'
  | 'config.imported'
  | 'profiles.imported'
  | 'profiles.forgejo.imported'
  | 'profiles.pending'
  | 'profiles.seeded'
  | 'intake'
  | 'cliCheck.history'
  | 'notices.dismissed'
  | 'eventLog.memory'
  | 'cli.downloaded'
  | 'machines.certificate'
  | 'machines.own'
  | 'machines.keySalt'
  | 'secrets.runKey'
  | 'memory.transferred'
  | 'memory.folders'
  | 'config.own'
  | 'machines.accountLinks'
  | 'machines.runLevels'
  | 'notify.secrets'
  | 'notify.held'
  | 'notify.actions'
  | 'notify.telegram'
  | 'notify.pushed'
  | 'reports.alive'
  | 'projects.order'
  | 'projects.folders'
  /** A random id of the process that last opened the database in a Postgres: a reconnection finds out whether another one wrote (BTN-2161). */
  | 'storage.owner'
  /** In the folder's database: the server (`host:port/name`) the page asked to move the state into at the next start (BTN-2163). */
  | 'storage.moveTo'
  /** In the folder's database: the server the state was moved into, so the folder is stale from then on (BTN-2163). */
  | 'storage.movedTo'

/** `undefined` — never written. */
export async function stateValue(db: Queryable, name: StateName): Promise<unknown> {
  const { rows } = await db.query<{ value: string }>('select value from service_state where name = $1', [name])
  return rows[0] === undefined ? undefined : JSON.parse(rows[0].value)
}

export async function dropStateValue(db: Queryable, name: StateName): Promise<void> {
  await db.query('delete from service_state where name = $1', [name])
}

/** Starts its write at the call: see `Writes`. */
export async function setStateValue(db: Queryable, name: StateName, value: unknown): Promise<void> {
  await db.query('insert into service_state (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value', [name, JSON.stringify(value)])
}
