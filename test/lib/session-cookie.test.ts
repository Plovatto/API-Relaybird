import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  clearSessionCookie,
  readSessionToken,
  readSessionTokenFromHeader,
  setSessionCookie,
  shouldUseSecureCookie,
} from '../../src/lib/session-cookie.js';

const requestWithCookie = (cookie: string | undefined) =>
  ({ get: (name: string) => (name === 'cookie' ? cookie : undefined) }) as unknown as Request;

describe('session cookie', () => {
  it('SEG-04 reads rb_session among other cookies', () => {
    expect(readSessionToken(requestWithCookie('theme=dark; rb_session=abc_DEF-123; x=y'))).toBe(
      'abc_DEF-123',
    );
  });

  it('SEG-04 ignores a missing, empty or differently named cookie', () => {
    expect(readSessionToken(requestWithCookie(undefined))).toBeUndefined();
    expect(readSessionToken(requestWithCookie('rb_session='))).toBeUndefined();
    expect(readSessionToken(requestWithCookie('rb_session_other=abc'))).toBeUndefined();
  });

  it('SEG-04 reads the token from a raw Cookie header', () => {
    expect(readSessionTokenFromHeader('a=1; rb_session=tok')).toBe('tok');
    expect(readSessionTokenFromHeader(undefined)).toBeUndefined();
    expect(readSessionTokenFromHeader('')).toBeUndefined();
  });

  it('SEG-04 sets HttpOnly SameSite=Strict Path=/ for 30 days without a Domain', () => {
    const cookie = vi.fn();

    setSessionCookie({ cookie } as unknown as Response, 'token', false);

    expect(cookie).toHaveBeenCalledWith('rb_session', 'token', {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: false,
      maxAge: 30 * 86_400_000,
    });
  });

  it('SEG-04 clears the cookie with the same attributes', () => {
    const clearCookie = vi.fn();

    clearSessionCookie({ clearCookie } as unknown as Response, true);

    expect(clearCookie).toHaveBeenCalledWith('rb_session', {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: true,
    });
  });

  it('SEG-04 uses Secure in production or with an https web origin only', () => {
    expect(shouldUseSecureCookie({ NODE_ENV: 'production', WEB_ORIGIN: 'http://x.test' })).toBe(
      true,
    );
    expect(shouldUseSecureCookie({ NODE_ENV: 'development', WEB_ORIGIN: 'https://x.test' })).toBe(
      true,
    );
    expect(shouldUseSecureCookie({ NODE_ENV: 'development', WEB_ORIGIN: 'http://localhost' })).toBe(
      false,
    );
  });
});
