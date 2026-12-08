import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { commonPasswordsFile, isCommonPassword } from '../../src/lib/common-passwords.js';

describe('common password list', () => {
  it('ships about ten thousand plain-text entries, one per line', () => {
    const lines = readFileSync(commonPasswordsFile, 'utf8').split('\n').filter(Boolean);

    expect(lines.length).toBeGreaterThanOrEqual(9_000);
    expect(lines.every((line) => !line.includes('\r') && line === line.trim())).toBe(true);
  });

  it('SEG-03 rejects a password from the common list', () => {
    expect(isCommonPassword('password')).toBe(true);
    expect(isCommonPassword('123456')).toBe(true);
  });

  it('SEG-03 compares case-insensitively', () => {
    expect(isCommonPassword('PassWord')).toBe(true);
    expect(isCommonPassword('QWERTY')).toBe(true);
  });

  it('accepts a password that is not on the list', () => {
    expect(isCommonPassword('x7-Kp2!vQm9-zzLw')).toBe(false);
  });
});
