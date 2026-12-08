import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, type LocalizedMessage } from '../lib/app-error.js';
import { resolveLocale } from '../lib/locale.js';
import { messages } from '../lib/messages.js';

const sendError = (
  req: Request,
  res: Response,
  status: number,
  code: string,
  message: LocalizedMessage,
  details?: Record<string, unknown>,
): void => {
  const retryAfter = details?.retryAfterSeconds;
  if (typeof retryAfter === 'number') {
    res.setHeader('Retry-After', String(retryAfter));
  }
  const locale = resolveLocale(req.get('accept-language'));
  res.status(status).json({ code, message: message[locale], details: details ?? {} });
};

const hasErrorType = (error: unknown, type: string): boolean =>
  typeof error === 'object' && error !== null && 'type' in error && error.type === type;

const isBodyParseError = (error: unknown): boolean => hasErrorType(error, 'entity.parse.failed');

const isBodyTooLargeError = (error: unknown): boolean => hasErrorType(error, 'entity.too.large');

const zodFields = (error: ZodError): Record<string, string[]> => {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.map((segment) => String(segment)).join('.') || '_';
    (fields[path] ??= []).push(issue.message);
  }
  return fields;
};

export const notFoundHandler: RequestHandler = (req, res) => {
  sendError(req, res, 404, 'NOT_FOUND', messages.NOT_FOUND);
};

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof AppError) {
    sendError(req, res, error.status, error.code, error.localizedMessage, error.details);
    return;
  }
  if (error instanceof ZodError) {
    sendError(req, res, 400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED, {
      fields: zodFields(error),
    });
    return;
  }
  if (isBodyParseError(error)) {
    sendError(req, res, 400, 'VALIDATION_FAILED', messages.VALIDATION_FAILED);
    return;
  }
  if (isBodyTooLargeError(error)) {
    sendError(req, res, 413, 'PAYLOAD_TOO_LARGE', messages.PAYLOAD_TOO_LARGE);
    return;
  }
  req.log.error({ err: error }, 'unhandled error');
  const requestId = res.getHeader('X-Request-Id');
  sendError(req, res, 500, 'INTERNAL_ERROR', messages.INTERNAL_ERROR, {
    requestId: typeof requestId === 'string' ? requestId : undefined,
  });
};
