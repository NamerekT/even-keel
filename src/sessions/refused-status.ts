/** What a 403 says when it is the key that is refused, not the access to a model, a region or a feature. */
const KEY_REFUSED = /invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|authentication_error|api[ _-]?key (has been |is |was )?(disabled|revoked|expired)/i

/**
 * Whether a provider's HTTP answer refuses the sign-in itself (`apiErrorKind` `auth`, the chat's card): a 401 always,
 * a 403 only when `said` — the answer's words — names the key.
 */
export function refusedStatus(status: unknown, said: string): boolean {
  return status === 401 || (status === 403 && KEY_REFUSED.test(said))
}
