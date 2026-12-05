import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/** A URL the checker refuses to request, with a reason a person can act on. */
export class BlockedUrlError extends Error {}

/** The ports a monitored URL may use. An empty string is the scheme's default, 80 or 443. */
const ALLOWED_PORTS = new Set(['', '80', '443', '8080', '8443']);

// Addresses that are not on the public internet. A check runs inside your deployment, so without
// this list a monitor could make the app request itself, its own runtime, or a private network.
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including cloud metadata endpoints
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and the broadcast address
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64, which maps to IPv4 as well
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}
// An IPv4-mapped IPv6 address such as ::ffff:127.0.0.1 needs no rule of its own: BlockList checks
// it against the IPv4 ranges above.

/** Checks the scheme and port, then refuses unless every address the host resolves to is public. */
export async function assertPublicUrl(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError('Only http:// and https:// URLs can be checked');
  }
  if (!ALLOWED_PORTS.has(url.port)) {
    throw new BlockedUrlError(`Port ${url.port} is not allowed. Use 80, 443, 8080 or 8443`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Some machines have no hosts-file entry for localhost, so refuse the name before any lookup.
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new BlockedUrlError(`${url.hostname} points to this machine`);
  }
  const family = isIP(host);
  // A DNS failure throws here, and the check reports it as one.
  const addresses = family ? [{ address: host, family }] : await lookup(host, { all: true, verbatim: true });
  for (const { address, family } of addresses) {
    if (blocked.check(address, family === 6 ? 'ipv6' : 'ipv4')) {
      throw new BlockedUrlError(`${url.hostname} points to a private or local address (${address})`);
    }
  }
}
