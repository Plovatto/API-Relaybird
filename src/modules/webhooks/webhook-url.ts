import { WEBHOOK_LOOPBACK_HOSTS, WEBHOOK_URL } from '../../config/webhooks.js';
import { resolvePublicAddresses, systemResolver, type HostResolver } from '../../lib/ssrf-guard.js';
import { UrlBlockedError, UrlUnreachableError } from '../../lib/url-errors.js';

type WebhookUrlBlockReason =
  'invalid' | 'scheme' | 'port' | 'credentials' | 'private_address' | 'unresolvable';

export class WebhookUrlBlockedError extends Error {
  constructor(readonly reason: WebhookUrlBlockReason) {
    super(`Webhook URL blocked: ${reason}`);
    this.name = 'WebhookUrlBlockedError';
  }
}

interface WebhookUrlPolicyOptions {
  allowLoopback: boolean;
}

interface WebhookUrlOptions extends WebhookUrlPolicyOptions {
  resolver?: HostResolver;
}

export interface CheckedWebhookUrl {
  url: URL;
  loopback: boolean;
}

const parse = (raw: string): URL => {
  if (raw.length > WEBHOOK_URL.maxLength || raw.includes('#')) {
    throw new WebhookUrlBlockedError('invalid');
  }
  try {
    return new URL(raw);
  } catch {
    throw new WebhookUrlBlockedError('invalid');
  }
};

const isLoopbackTarget = (url: URL): boolean =>
  WEBHOOK_LOOPBACK_HOSTS.has(url.hostname) &&
  (url.protocol === 'http:' || url.protocol === 'https:');

export const checkWebhookUrlPolicy = (
  raw: string,
  { allowLoopback }: WebhookUrlPolicyOptions,
): CheckedWebhookUrl => {
  const url = parse(raw);
  if (url.username !== '' || url.password !== '') throw new WebhookUrlBlockedError('credentials');
  if (allowLoopback && isLoopbackTarget(url)) return { url, loopback: true };
  if (url.protocol !== 'https:') throw new WebhookUrlBlockedError('scheme');
  if (url.port !== '' && url.port !== WEBHOOK_URL.httpsPort) {
    throw new WebhookUrlBlockedError('port');
  }
  return { url, loopback: false };
};

const assertPublicHost = async (url: URL, resolver: HostResolver): Promise<void> => {
  try {
    await resolvePublicAddresses(url, resolver);
  } catch (error) {
    if (error instanceof UrlBlockedError) throw new WebhookUrlBlockedError('private_address');
    if (error instanceof UrlUnreachableError) throw new WebhookUrlBlockedError('unresolvable');
    throw error;
  }
};

export const assertWebhookUrl = async (
  raw: string,
  { allowLoopback, resolver = systemResolver }: WebhookUrlOptions,
): Promise<CheckedWebhookUrl> => {
  const checked = checkWebhookUrlPolicy(raw, { allowLoopback });
  if (!checked.loopback) await assertPublicHost(checked.url, resolver);
  return checked;
};
