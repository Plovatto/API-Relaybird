import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { WEBHOOK_SIGNATURE } from '../../src/config/webhooks.js';
import { serializeEnvelope } from '../../src/modules/webhooks/webhook-envelope.js';
import { signatureHeader } from '../../src/modules/webhooks/webhook-signature.js';

interface FlowNode {
  name: string;
  type: string;
  parameters: Record<string, unknown>;
}

interface Flow {
  nodes: FlowNode[];
  connections: Record<string, { main: { node: string }[][] }>;
}

interface VerifyOutput {
  valid: boolean;
  notify: boolean;
  type: string | null;
  eventId: string | null;
  text: string;
}

const flowText = readFileSync(new URL('../../n8n/relaybird-handoff.json', import.meta.url), 'utf8');
const flow = JSON.parse(flowText) as Flow;
const nodeByName = (name: string): FlowNode => {
  const found = flow.nodes.find((node) => node.name === name);
  if (!found) throw new Error(`missing node ${name}`);
  return found;
};
const jsCode = nodeByName('Verify signature').parameters['jsCode'] as string;
const requireFromTest = createRequire(import.meta.url);

const SECRET = 'whsec_unit_test_secret';
const NOW_SECONDS = 1_800_000_000;
const SIGNATURE_HEADER_NAME = WEBHOOK_SIGNATURE.headers.signature.toLowerCase();

const envelope = (type: string, data: Record<string, unknown>): string =>
  serializeEnvelope({
    id: 'evt_0190a1b2c3d47e8f9a0b1c2d3e4f5a6b',
    type,
    createdAt: '2026-12-11T10:00:00.000Z',
    organizationId: 'org_1',
    data,
  });

const handoffBody = envelope('conversation.handoff_requested', {
  conversationId: 'c1',
  reason: 'visitor_request',
  locale: 'pt',
  pageUrl: null,
  handoffAt: '2026-12-11T10:00:00.000Z',
  inboxUrl: 'https://app.example.com/pt/app/inbox?c=c1',
});

interface RunOptions {
  body: string;
  header: string;
  secret?: string;
  nowSeconds?: number;
  binary?: boolean;
}

const run = async (options: RunOptions): Promise<VerifyOutput> => {
  const { body, header, secret = SECRET, nowSeconds = NOW_SECONDS, binary = true } = options;
  const item = {
    json: { headers: { [SIGNATURE_HEADER_NAME]: header }, body: JSON.parse(body) as unknown },
    ...(binary ? { binary: { data: { mimeType: 'application/json' } } } : {}),
  };
  const context = {
    require: requireFromTest,
    Buffer,
    JSON,
    Math,
    Number,
    String,
    Date: { now: () => nowSeconds * 1000 },
    $input: { first: () => item },
    $: () => ({ first: () => ({ json: { webhookSecret: secret } }) }),
    helpers: { getBinaryDataBuffer: () => Promise.resolve(Buffer.from(body, 'utf8')) },
  };
  const script = new vm.Script(`(async function () {${jsCode}\n})`);
  const factory = script.runInNewContext(context) as () => Promise<{ json: VerifyOutput }[]>;
  const result = await factory.call(context);
  const first = result[0];
  if (!first) throw new Error('the code node returned no item');
  return first.json;
};

const signed = (body: string, secret = SECRET, t = NOW_SECONDS): string =>
  signatureHeader(secret, body, t);

describe('n8n handoff flow', () => {
  it('RF-HOOK-06 the flow has the webhook, config, verify, branch, Telegram and response nodes connected in order', () => {
    expect(nodeByName('Webhook')).toMatchObject({
      type: 'n8n-nodes-base.webhook',
      parameters: {
        httpMethod: 'POST',
        path: 'relaybird',
        responseMode: 'responseNode',
        options: { rawBody: true },
      },
    });
    expect(nodeByName('Config').type).toBe('n8n-nodes-base.set');
    expect(nodeByName('Verify signature').type).toBe('n8n-nodes-base.code');
    expect(nodeByName('Send Telegram message').type).toBe('n8n-nodes-base.telegram');
    expect(nodeByName('Respond 204').parameters).toMatchObject({
      options: { responseCode: 204 },
    });
    expect(nodeByName('Respond 401').parameters).toMatchObject({
      options: { responseCode: 401 },
    });

    const targets = (name: string): string[][] =>
      (flow.connections[name]?.main ?? []).map((outputs) => outputs.map((link) => link.node));
    expect(targets('Webhook')).toEqual([['Config']]);
    expect(targets('Config')).toEqual([['Verify signature']]);
    expect(targets('Verify signature')).toEqual([['Valid signature?']]);
    expect(targets('Valid signature?')).toEqual([['Notify event?'], ['Respond 401']]);
    expect(targets('Notify event?')).toEqual([['Send Telegram message'], ['Respond 204']]);
    expect(targets('Send Telegram message')).toEqual([['Respond 204']]);
  });

  it('RF-HOOK-06 the verify code accepts a body signed by the API signer', async () => {
    const output = await run({ body: handoffBody, header: signed(handoffBody) });

    expect(output).toMatchObject({
      valid: true,
      type: 'conversation.handoff_requested',
      eventId: 'evt_0190a1b2c3d47e8f9a0b1c2d3e4f5a6b',
    });
  });

  it('RF-HOOK-06 the raw-body fallback reproduces the signature', async () => {
    const output = await run({ body: handoffBody, header: signed(handoffBody), binary: false });

    expect(output.valid).toBe(true);
  });

  it('SEG-15 the verify code rejects a changed body, another secret and a timestamp older than 5 minutes', async () => {
    const header = signed(handoffBody);
    const tampered = handoffBody.replace('visitor_request', 'two_fallbacks');

    expect((await run({ body: tampered, header })).valid).toBe(false);
    expect((await run({ body: handoffBody, header, secret: 'whsec_other_secret' })).valid).toBe(
      false,
    );
    const stale = signed(handoffBody, SECRET, NOW_SECONDS - 301);
    expect((await run({ body: handoffBody, header: stale })).valid).toBe(false);
    const recent = signed(handoffBody, SECRET, NOW_SECONDS - 299);
    expect((await run({ body: handoffBody, header: recent })).valid).toBe(true);
    expect((await run({ body: handoffBody, header: '' })).valid).toBe(false);
    expect((await run({ body: handoffBody, header: 't=abc,v1=zz' })).valid).toBe(false);
  });

  it('RF-HOOK-06 conversation.handoff_requested reaches the Telegram branch with reason, language and inbox link only', async () => {
    const output = await run({ body: handoffBody, header: signed(handoffBody) });

    expect(output.notify).toBe(true);
    expect(output.text).toContain('Reason: visitor_request');
    expect(output.text).toContain('Language: pt');
    expect(output.text).toContain('https://app.example.com/pt/app/inbox?c=c1');
  });

  it('RF-HOOK-06 webhook.test reaches the Telegram branch', async () => {
    const body = envelope('webhook.test', { endpointId: 'ep_1', message: 'Hello from Relaybird' });
    const output = await run({ body, header: signed(body) });

    expect(output).toMatchObject({ valid: true, notify: true, type: 'webhook.test' });
    expect(output.text).toContain('Hello from Relaybird');
  });

  it('RF-HOOK-06 other valid types take the 204 branch and invalid ones the 401 branch', async () => {
    const body = envelope('conversation.closed', {
      conversationId: 'c1',
      closedBy: 'agent',
      closedAt: '2026-12-11T10:00:00.000Z',
    });

    expect(await run({ body, header: signed(body) })).toMatchObject({
      valid: true,
      notify: false,
      type: 'conversation.closed',
    });
    expect(await run({ body, header: signed(body, 'whsec_other_secret') })).toMatchObject({
      valid: false,
      notify: false,
    });
  });

  it('SEG-17 the flow file holds only placeholders', () => {
    const secrets = flowText.match(/whsec_[A-Za-z0-9_-]+/g) ?? [];
    const config = nodeByName('Config').parameters;

    expect(secrets).toEqual(['whsec_replace_me']);
    expect(flowText).not.toMatch(/[0-9]{8,10}:[A-Za-z0-9_-]{30,}/);
    expect(JSON.stringify(config)).toContain('"value":"replace_me"');
  });
});
