/**
 * The account of a machine's row in the hub's database: `global` there is another folder than the hub's `global`, and
 * the limit shares and the spend by account must not mix them. A file of its own: the page reads it too, without the
 * collector's types.
 */
export const machineAccount = (account: string, machine: string): string => `${account}@${machine}`
