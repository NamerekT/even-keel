import { existsSync } from 'node:fs'

/** Even Keel runs in a container. The official image also carries its own marker for runtimes that omit Docker's or Podman's. */
export const inContainer = process.platform === 'linux' &&
  ['/etc/even-keel-container', '/.dockerenv', '/run/.containerenv'].some((file) => existsSync(file))
