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

export const createHttpLogger = (logger: Logger) =>
  pinoHttp({
    logger,
    quietReqLogger: true,
    customAttributeKeys: { reqId: 'requestId' },
    genReqId: (_req, res) => {
      const id = randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },
  });
