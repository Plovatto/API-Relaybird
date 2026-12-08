import { isIPv4, isIPv6 } from 'node:net';

const MAPPED_PREFIX = '::ffff:';
const IPV6_GROUPS = 8;
const IPV6_KEPT_GROUPS = 3;

const expandIPv6 = (ip: string): string[] => {
  const [head = '', tail] = ip.split('::');
  const headGroups = head === '' ? [] : head.split(':');
  if (tail === undefined) return headGroups;
  const tailGroups = tail === '' ? [] : tail.split(':');
  const missing = IPV6_GROUPS - headGroups.length - tailGroups.length;
  return [...headGroups, ...Array<string>(missing).fill('0'), ...tailGroups];
};

export const approximateIp = (ip: string | undefined): string | null => {
  if (!ip) return null;
  const lower = ip.toLowerCase();
  const candidate = lower.startsWith(MAPPED_PREFIX) ? lower.slice(MAPPED_PREFIX.length) : lower;
  if (isIPv4(candidate)) {
    return `${candidate.split('.').slice(0, 3).join('.')}.0`;
  }
  if (isIPv6(candidate)) {
    const kept = expandIPv6(candidate)
      .slice(0, IPV6_KEPT_GROUPS)
      .map((group) => group.replace(/^0+(?=.)/, ''));
    return `${kept.join(':')}::`;
  }
  return null;
};
