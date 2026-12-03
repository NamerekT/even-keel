/** Two e-mails of one account, as the CLIs write them in any case; `null` is no one's. */
export const sameEmail = (a: string | null, b: string | null): boolean => a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

interface Folder {
  key: string
  agent: string
  status?: { email?: string | null } | null
  lastEmail?: string | null
  longToken?: unknown
  heldKey?: { print?: string }
}

/**
 * The hub's folder a machine elsewhere's account is known by (BTN-1570, BTN-1584): the same agent and e-mail, a full
 * sign-in before a long token. Its name is the account's name on the hub and on every machine. A folder keeping a key
 * of its own (`print`, EKR-155) is known by the key's print alone: the e-mail of a key folder is only its folder's name.
 */
export function hubFolderOf<T extends Folder>(hub: readonly T[], agent: string, email: string | null, print?: string): T | undefined {
  if (print !== undefined) return hub.find((entry) => entry.agent === agent && entry.heldKey?.print === print)
  const same = hub.filter((entry) => entry.agent === agent && sameEmail(entry.status?.email ?? entry.lastEmail ?? null, email))
  return same.find((entry) => entry.longToken === undefined) ?? same[0]
}
