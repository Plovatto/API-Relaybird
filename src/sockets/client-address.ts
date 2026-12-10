import type { IncomingHttpHeaders } from 'node:http';

export interface HandshakeAddress {
  address: string;
  headers: IncomingHttpHeaders;
}

export const clientAddress = (
  { address, headers }: HandshakeAddress,
  trustedHops: number,
): string => {
  const forwarded = headers['x-forwarded-for'];
  const header = Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? '');
  const hops = header
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .reverse();
  const chain = [address, ...hops];
  return chain[Math.min(trustedHops, chain.length - 1)] ?? address;
};
