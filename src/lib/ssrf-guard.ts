import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { UrlBlockedError, UrlUnreachableError } from './url-errors.js';

export type HostResolver = (hostname: string) => Promise<string[]>;

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const ALLOWED_PORTS = new Set(['', '80', '443']);

const BLOCKED_IPV4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const BLOCKED_IPV6: readonly (readonly [string, number])[] = [
  ['::', 96],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['64:ff9b:1::', 48],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
];

const blockList = new BlockList();
for (const [network, prefix] of BLOCKED_IPV4) blockList.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of BLOCKED_IPV6) blockList.addSubnet(network, prefix, 'ipv6');

const IPV6_GROUPS = 8;
const MAPPED_PREFIX_BYTES = 10;
const NAT64_PREFIX = [0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0];

const dottedToGroups = (dotted: string): string[] => {
  const [a = 0, b = 0, c = 0, d = 0] = dotted.split('.').map(Number);
  return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
};

const groupsOf = (part: string): string[] => (part === '' ? [] : part.split(':'));

const ipv6ToBytes = (address: string): number[] => {
  const [head = '', tail] = address.toLowerCase().split('::');
  const expand = (part: string): string[] => {
    const groups = groupsOf(part);
    const last = groups.at(-1);
    if (last?.includes('.')) return [...groups.slice(0, -1), ...dottedToGroups(last)];
    return groups;
  };
  const headGroups = expand(head);
  const tailGroups = tail === undefined ? [] : expand(tail);
  const missing =
    tail === undefined ? 0 : Math.max(0, IPV6_GROUPS - headGroups.length - tailGroups.length);
  const groups = [...headGroups, ...Array<string>(missing).fill('0'), ...tailGroups];
  return groups.flatMap((group) => {
    const value = Number.parseInt(group, 16);
    return [value >> 8, value & 0xff];
  });
};

const bytesToIPv4 = (bytes: number[]): string => bytes.join('.');

const embeddedIPv4 = (bytes: number[]): string | undefined => {
  const mapped =
    bytes.slice(0, MAPPED_PREFIX_BYTES).every((byte) => byte === 0) &&
    bytes[10] === 0xff &&
    bytes[11] === 0xff;
  if (mapped) return bytesToIPv4(bytes.slice(12));
  if (NAT64_PREFIX.every((byte, index) => bytes[index] === byte)) {
    return bytesToIPv4(bytes.slice(12));
  }
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return bytesToIPv4(bytes.slice(2, 6));
  return undefined;
};

export const isBlockedAddress = (address: string): boolean => {
  if (address.includes('%')) return true;
  const family = isIP(address);
  if (family === 4) return blockList.check(address, 'ipv4');
  if (family === 6) {
    const embedded = embeddedIPv4(ipv6ToBytes(address));
    if (embedded !== undefined) return isBlockedAddress(embedded);
    return blockList.check(address, 'ipv6');
  }
  return true;
};

export const validateUrl = (input: string | URL, { anyPort = false } = {}): URL => {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UrlBlockedError('invalid URL');
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) throw new UrlBlockedError('unsupported scheme');
  if (url.username !== '' || url.password !== '') throw new UrlBlockedError('credentials in URL');
  if (!anyPort && !ALLOWED_PORTS.has(url.port)) throw new UrlBlockedError('port not allowed');
  if (url.hostname === '') throw new UrlBlockedError('missing host');
  return url;
};

export const systemResolver: HostResolver = async (hostname) => {
  const entries = await lookup(hostname, { all: true, order: 'verbatim' });
  return entries.map((entry) => entry.address);
};

export const hostnameOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '');

const toResolved = (address: string): ResolvedAddress => ({
  address,
  family: isIP(address) === 6 ? 6 : 4,
});

export const resolvePublicAddresses = async (
  url: URL,
  resolver: HostResolver = systemResolver,
): Promise<ResolvedAddress[]> => {
  const host = hostnameOf(url);
  let addresses: string[];
  if (isIP(host) === 0) {
    try {
      addresses = await resolver(host);
    } catch (error) {
      throw new UrlUnreachableError('host could not be resolved', { cause: error });
    }
  } else {
    addresses = [host];
  }
  if (addresses.length === 0) throw new UrlUnreachableError('host has no addresses');
  if (addresses.some(isBlockedAddress)) {
    throw new UrlBlockedError('host resolves to a non-public address');
  }
  return addresses.map(toResolved);
};
