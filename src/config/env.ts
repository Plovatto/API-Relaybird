import { z } from 'zod';
import { DEFAULT_RETENTION_MODE, RETENTION_MODES } from './retention.js';
import { isPublicKey } from './widget.js';

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

const nonEmpty = z.string().min(1, 'must not be empty');
const positiveInt = z.coerce.number().int().positive();
const modelList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((model) => model.trim())
      .filter((model) => model !== ''),
  )
  .pipe(z.array(nonEmpty).min(1, 'must list at least one model'));

const isBase64Key = (value: string): boolean => {
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === 32 && decoded.toString('base64') === value;
};

const isOrigin = (value: string): boolean => URL.canParse(value) && new URL(value).origin === value;

const providerKeys = {
  gemini: ['GEMINI_API_KEY', 'GEMINI_CHAT_MODELS', 'GEMINI_EMBED_MODEL'],
  groq: ['GROQ_API_KEY', 'GROQ_MODELS', 'GEMINI_API_KEY', 'GEMINI_EMBED_MODEL'],
  fake: [],
} as const;

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
    GLOBAL_RATE_LIMIT_PER_MINUTE: positiveInt.optional(),
    DATABASE_URL: z.url(),
    WEB_ORIGIN: z.url().refine(isOrigin, 'must be an origin without path or trailing slash'),
    ENCRYPTION_KEY: z.string().refine(isBase64Key, 'must be base64 encoding exactly 32 bytes'),
    R2_ACCOUNT_ID: nonEmpty,
    R2_ACCESS_KEY_ID: nonEmpty,
    R2_SECRET_ACCESS_KEY: nonEmpty,
    R2_BUCKET_NAME: nonEmpty,
    R2_ENDPOINT: z.url().optional(),
    STORAGE_DRIVER: z.enum(['r2', 'memory']).default('r2'),
    LLM_PROVIDER: z.enum(['gemini', 'groq', 'fake']),
    GEMINI_API_KEY: nonEmpty.optional(),
    GEMINI_CHAT_MODELS: modelList.optional(),
    GEMINI_EMBED_MODEL: nonEmpty.optional(),
    GROQ_API_KEY: nonEmpty.optional(),
    GROQ_MODELS: modelList.optional(),
    PLATFORM_DAILY_LLM_LIMIT: positiveInt,
    PLATFORM_DAILY_EMBED_LIMIT: positiveInt,
    STRIPE_SECRET_KEY: z
      .string()
      .startsWith('sk_test_', 'must start with sk_test_ (test mode only)')
      .optional(),
    STRIPE_WEBHOOK_SECRET: nonEmpty.optional(),
    STRIPE_PRICE_PRO: nonEmpty.optional(),
    STRIPE_API_BASE_URL: z.url().optional(),
    METRICS_TOKEN: z.string().trim().min(32, 'must be at least 32 characters'),
    WEBHOOK_ALLOW_LOOPBACK: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    RETENTION_MODE: z.enum(RETENTION_MODES).default(DEFAULT_RETENTION_MODE),
    DEMO_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    DEMO_ORG_SLUG: nonEmpty.optional(),
    DEMO_WIDGET_PUBLIC_KEY: z
      .string()
      .refine(isPublicKey, 'must be pk_live_ followed by 24 letters or digits')
      .optional(),
  })
  .superRefine((env, ctx) => {
    for (const key of providerKeys[env.LLM_PROVIDER]) {
      if (env[key] === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `required when LLM_PROVIDER is ${env.LLM_PROVIDER}`,
        });
      }
    }
    if (env.STORAGE_DRIVER === 'memory' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_DRIVER'],
        message: 'memory is not allowed when NODE_ENV is production',
      });
    }
    if (env.LLM_PROVIDER === 'fake' && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['LLM_PROVIDER'],
        message: 'fake is not allowed when NODE_ENV is production',
      });
    }
    if (env.WEBHOOK_ALLOW_LOOPBACK && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['WEBHOOK_ALLOW_LOOPBACK'],
        message: 'is not allowed when NODE_ENV is production',
      });
    }
    if (env.GLOBAL_RATE_LIMIT_PER_MINUTE !== undefined && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['GLOBAL_RATE_LIMIT_PER_MINUTE'],
        message: 'is not allowed when NODE_ENV is production',
      });
    }
    if (env.STRIPE_API_BASE_URL !== undefined && env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_API_BASE_URL'],
        message: 'is not allowed when NODE_ENV is production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

type BillingEnv = Env & { STRIPE_SECRET_KEY: string; STRIPE_PRICE_PRO: string };

export const billingConfigured = (env: Env): env is BillingEnv =>
  env.STRIPE_SECRET_KEY !== undefined && env.STRIPE_PRICE_PRO !== undefined;

export const parseEnv = (source: Record<string, string | undefined>): Env => {
  const filled = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(filled);
  if (result.success) return result.data;
  const lines = result.error.issues.map(
    (issue) =>
      `- ${issue.path.map((segment) => String(segment)).join('.') || 'env'}: ${issue.message}`,
  );
  throw new EnvError(lines.join('\n'));
};
