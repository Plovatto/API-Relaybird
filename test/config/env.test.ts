import { describe, expect, it } from 'vitest';
import { billingConfigured, EnvError, parseEnv } from '../../src/config/env.js';
import { validEnvSource } from '../fixtures/env.js';

const messageOf = (source: Record<string, string | undefined>): string => {
  try {
    parseEnv(source);
  } catch (error) {
    if (error instanceof EnvError) return error.message;
    throw error;
  }
  throw new Error('expected parseEnv to throw');
};

describe('env', () => {
  it('RNF-14 refuses to start with a live Stripe key', () => {
    const message = messageOf({ ...validEnvSource(), STRIPE_SECRET_KEY: 'sk_live_abc' });

    expect(message).toContain('STRIPE_SECRET_KEY');
  });

  it('RNF-14 a Stripe key that does not start with sk_test_ is still refused', () => {
    const message = messageOf({ ...validEnvSource(), STRIPE_SECRET_KEY: 'rk_test_abc' });

    expect(message).toContain('STRIPE_SECRET_KEY');
  });

  it('parses without any STRIPE_ variable', () => {
    const env = parseEnv({
      ...validEnvSource(),
      STRIPE_SECRET_KEY: undefined,
      STRIPE_WEBHOOK_SECRET: undefined,
      STRIPE_PRICE_PRO: undefined,
    });

    expect(env).toMatchObject({ STRIPE_SECRET_KEY: undefined, STRIPE_PRICE_PRO: undefined });
    expect(billingConfigured(env)).toBe(false);
  });

  it('refuses STRIPE_API_BASE_URL when NODE_ENV is production', () => {
    const source = { ...validEnvSource(), STRIPE_API_BASE_URL: 'http://127.0.0.1:12111' };

    expect(parseEnv(source).STRIPE_API_BASE_URL).toBe('http://127.0.0.1:12111');
    expect(messageOf({ ...source, NODE_ENV: 'production' })).toContain('STRIPE_API_BASE_URL');
  });

  it('billingConfigured needs the secret key and the price', () => {
    const configured = (overrides: Record<string, string | undefined>): boolean =>
      billingConfigured(parseEnv({ ...validEnvSource(), ...overrides }));

    expect(configured({})).toBe(true);
    expect(configured({ STRIPE_PRICE_PRO: undefined })).toBe(false);
    expect(configured({ STRIPE_SECRET_KEY: undefined })).toBe(false);
    expect(configured({ STRIPE_WEBHOOK_SECRET: undefined })).toBe(true);
  });

  it('reports a missing required variable by name', () => {
    const source = { ...validEnvSource(), DATABASE_URL: undefined };

    expect(messageOf(source)).toContain('DATABASE_URL');
  });

  it('reports a malformed WEB_ORIGIN as an env error', () => {
    expect(messageOf({ ...validEnvSource(), WEB_ORIGIN: 'not a url' })).toContain('WEB_ORIGIN');
  });

  it('rejects a WEB_ORIGIN with a path', () => {
    const message = messageOf({ ...validEnvSource(), WEB_ORIGIN: 'https://relaybird.example/app' });

    expect(message).toContain('WEB_ORIGIN');
  });

  it('refuses STORAGE_DRIVER=memory with NODE_ENV=production', () => {
    const message = messageOf({
      ...validEnvSource(),
      NODE_ENV: 'production',
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'key',
      GEMINI_CHAT_MODELS: 'chat',
      GEMINI_EMBED_MODEL: 'embed',
      STORAGE_DRIVER: 'memory',
    });

    expect(message).toContain('STORAGE_DRIVER');
  });

  it('SEG-16 refuses GLOBAL_RATE_LIMIT_PER_MINUTE with NODE_ENV=production', () => {
    const message = messageOf({
      ...validEnvSource(),
      NODE_ENV: 'production',
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'key',
      GEMINI_CHAT_MODELS: 'chat',
      GEMINI_EMBED_MODEL: 'embed',
      GLOBAL_RATE_LIMIT_PER_MINUTE: '5000',
    });

    expect(message).toContain('GLOBAL_RATE_LIMIT_PER_MINUTE');
  });

  it('accepts GLOBAL_RATE_LIMIT_PER_MINUTE outside production and leaves it unset by default', () => {
    expect(parseEnv({ ...validEnvSource(), GLOBAL_RATE_LIMIT_PER_MINUTE: '5000' })).toMatchObject({
      GLOBAL_RATE_LIMIT_PER_MINUTE: 5000,
    });
    expect(parseEnv(validEnvSource()).GLOBAL_RATE_LIMIT_PER_MINUTE).toBeUndefined();
  });

  it('SEG-12 WEBHOOK_ALLOW_LOOPBACK defaults to false and is refused in production', () => {
    expect(parseEnv(validEnvSource()).WEBHOOK_ALLOW_LOOPBACK).toBe(false);
    expect(parseEnv({ ...validEnvSource(), WEBHOOK_ALLOW_LOOPBACK: 'true' })).toMatchObject({
      WEBHOOK_ALLOW_LOOPBACK: true,
    });

    const message = messageOf({
      ...validEnvSource(),
      NODE_ENV: 'production',
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'key',
      GEMINI_CHAT_MODELS: 'chat',
      GEMINI_EMBED_MODEL: 'embed',
      WEBHOOK_ALLOW_LOOPBACK: 'true',
    });

    expect(message).toContain('WEBHOOK_ALLOW_LOOPBACK');
  });

  it('defaults STORAGE_DRIVER to r2 and accepts an R2_ENDPOINT override', () => {
    const env = parseEnv({ ...validEnvSource(), R2_ENDPOINT: 'https://storage.example.com' });

    expect(env.STORAGE_DRIVER).toBe('r2');
    expect(env.R2_ENDPOINT).toBe('https://storage.example.com');
  });

  it('SEG-17 no secret value appears in env error messages', () => {
    const leakedStripe = 'sk_live_DO_NOT_LEAK_123';
    const leakedKey = 'not-a-valid-key-DO_NOT_LEAK_456';
    const message = messageOf({
      ...validEnvSource(),
      STRIPE_SECRET_KEY: leakedStripe,
      ENCRYPTION_KEY: leakedKey,
      DATABASE_URL: 'not a url DO_NOT_LEAK_789',
      PORT: 'DO_NOT_LEAK_PORT',
      STRIPE_API_BASE_URL: 'not a url DO_NOT_LEAK_STRIPE_URL',
      STRIPE_PRICE_PRO: undefined,
    });

    expect(message).toContain('ENCRYPTION_KEY');
    expect(message).not.toContain(leakedStripe);
    expect(message).not.toContain(leakedKey);
    expect(message).not.toContain('DO_NOT_LEAK');
  });

  it('rejects LLM_PROVIDER=fake in production', () => {
    const message = messageOf({ ...validEnvSource(), NODE_ENV: 'production' });

    expect(message).toContain('LLM_PROVIDER');
  });

  it('requires gemini keys when the provider is gemini', () => {
    const message = messageOf({ ...validEnvSource(), LLM_PROVIDER: 'gemini' });

    expect(message).toContain('GEMINI_API_KEY');
    expect(message).toContain('GEMINI_CHAT_MODELS');
    expect(message).toContain('GEMINI_EMBED_MODEL');
  });

  it('requires groq and gemini embedding keys when the provider is groq', () => {
    const message = messageOf({ ...validEnvSource(), LLM_PROVIDER: 'groq' });

    expect(message).toContain('GROQ_API_KEY');
    expect(message).toContain('GROQ_MODELS');
    expect(message).toContain('GEMINI_EMBED_MODEL');
  });

  it('accepts a complete gemini configuration', () => {
    const env = parseEnv({
      ...validEnvSource(),
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'fake-gemini-key',
      GEMINI_CHAT_MODELS: 'fake-chat',
      GEMINI_EMBED_MODEL: 'fake-embed',
    });

    expect(env.LLM_PROVIDER).toBe('gemini');
  });

  it('RF-AI-13 parses a comma-separated model list into trimmed entries in order', () => {
    const env = parseEnv({
      ...validEnvSource(),
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'fake-gemini-key',
      GEMINI_CHAT_MODELS: 'a, b ,c',
      GEMINI_EMBED_MODEL: 'fake-embed',
      GROQ_MODELS: 'x,y',
    });

    expect(env.GEMINI_CHAT_MODELS).toEqual(['a', 'b', 'c']);
    expect(env.GROQ_MODELS).toEqual(['x', 'y']);
  });

  it('RF-AI-13 refuses a model list without any model', () => {
    const message = messageOf({ ...validEnvSource(), GEMINI_CHAT_MODELS: ' , ,' });

    expect(message).toContain('GEMINI_CHAT_MODELS');
    expect(message).toContain('at least one model');
  });

  it('RF-AI-13 no longer reads the singular model variables', () => {
    const message = messageOf({
      ...validEnvSource(),
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'fake-gemini-key',
      GEMINI_CHAT_MODEL: 'old-chat',
      GEMINI_EMBED_MODEL: 'fake-embed',
    });

    expect(message).toContain('GEMINI_CHAT_MODELS');
  });

  it('applies defaults to optional variables', () => {
    const env = parseEnv({ ...validEnvSource(), NODE_ENV: undefined });

    expect(env).toMatchObject({
      PORT: 3001,
      LOG_LEVEL: 'info',
      NODE_ENV: 'development',
      TRUST_PROXY_HOPS: 0,
      DEMO_ENABLED: false,
    });
  });

  it('RF-WID-08 accepts a well formed DEMO_WIDGET_PUBLIC_KEY and leaves it optional', () => {
    const source = validEnvSource();
    delete source.DEMO_WIDGET_PUBLIC_KEY;

    expect(parseEnv(source).DEMO_WIDGET_PUBLIC_KEY).toBeUndefined();
    expect(
      parseEnv({ ...source, DEMO_WIDGET_PUBLIC_KEY: 'pk_live_0123456789abcdefABCDEFgh' })
        .DEMO_WIDGET_PUBLIC_KEY,
    ).toBe('pk_live_0123456789abcdefABCDEFgh');
  });

  it('PRIV-05 RETENTION_MODE defaults to dry-run and accepts off and enforce', () => {
    expect(parseEnv(validEnvSource()).RETENTION_MODE).toBe('dry-run');
    for (const mode of ['off', 'dry-run', 'enforce']) {
      expect(parseEnv({ ...validEnvSource(), RETENTION_MODE: mode }).RETENTION_MODE).toBe(mode);
    }
  });

  it('PRIV-05 RETENTION_MODE rejects unknown values', () => {
    expect(messageOf({ ...validEnvSource(), RETENTION_MODE: 'delete' })).toContain(
      'RETENTION_MODE',
    );
  });

  it('RF-WID-08 refuses a malformed DEMO_WIDGET_PUBLIC_KEY', () => {
    for (const value of ['pk_live_short', 'pk_test_0123456789abcdefABCDEFgh', 'not-a-key']) {
      expect(() => parseEnv({ ...validEnvSource(), DEMO_WIDGET_PUBLIC_KEY: value })).toThrow(
        'DEMO_WIDGET_PUBLIC_KEY',
      );
    }
  });
});
