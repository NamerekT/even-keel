/** The documentation of the latest release. The site's address stands here alone: when it moves, this line changes. */
export const DOCS_SITE = 'https://even-keel-site.boreray-balance.ts.net/docs/'

/**
 * A section of the guide on the site: `page` is the file's name in `docs/guide/` without `.md`, `heading` the anchor of
 * its heading. Call it with two string literals: `scripts/docs-site.test.ts` finds the calls by them and checks each
 * against `docs/guide/`.
 */
export const guideUrl = (page: string, heading: string): string => `${DOCS_SITE}${page}/#${heading}`
