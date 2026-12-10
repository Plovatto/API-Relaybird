import { randomUUID } from 'node:crypto';
import pino, { type DestinationStream, type Logger, type LevelWithSilent } from 'pino';
import { pinoHttp } from 'pino-http';

const sensitiveKeys = [
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
];

const redactPaths = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-forwarded-for"]',
  'req.headers["x-real-ip"]',
  'req.headers.forwarded',
  'res.headers["set-cookie"]',
  ...sensitiveKeys,
  ...sensitiveKeys.map((key) => `*.${key}`),
];

export interface LoggerOptions {
  level: LevelWithSilent;
  destination?: DestinationStream | undefined;
}

export const createLogger = ({ level, destination }: LoggerOptions): Logger =>
  pino({ level, redact: { paths: redactPaths, censor: '[REDACTED]' } }, destination);

const CLIENT_ADDRESS_KEYS = new Set(['remoteAddress', 'remotePort']);

const withoutClientAddress = (serialized: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(serialized).filter(([key]) => !CLIENT_ADDRESS_KEYS.has(key)));

export const createHttpLogger = (logger: Logger) =>
  pinoHttp({
    logger,
    quietReqLogger: true,
    serializers: { req: withoutClientAddress },
    customAttributeKeys: { reqId: 'requestId' },
    genReqId: (_req, res) => {
      const id = randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
  });
