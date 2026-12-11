import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../config/env.js';
import { SESSION_ABSOLUTE_TTL_MS, SESSION_COOKIE_NAME } from '../config/session.js';

export const shouldUseSecureCookie = (env: Pick<Env, 'NODE_ENV' | 'WEB_ORIGIN'>): boolean =>
  env.NODE_ENV === 'production' || env.WEB_ORIGIN.startsWith('https://');

const baseOptions = (secure: boolean): CookieOptions => ({
  httpOnly: true,
  sameSite: 'strict',
  path: '/',
  secure,
});

export const readSessionTokenFromHeader = (header: string | undefined): string | undefined => {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== SESSION_COOKIE_NAME) continue;
    const value = part.slice(separator + 1).trim();
    return value === '' ? undefined : value;
  }
  return undefined;
};

export const readSessionToken = (req: Request): string | undefined =>
  readSessionTokenFromHeader(req.get('cookie'));

export const setSessionCookie = (
  res: Response,
  token: string,
  secure: boolean,
  maxAgeMs: number = SESSION_ABSOLUTE_TTL_MS,
): void => {
  res.cookie(SESSION_COOKIE_NAME, token, {
    ...baseOptions(secure),
    maxAge: maxAgeMs,
  });
};

export const clearSessionCookie = (res: Response, secure: boolean): void => {
  res.clearCookie(SESSION_COOKIE_NAME, baseOptions(secure));
};
