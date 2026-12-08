import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const commonPasswordsFile = fileURLToPath(
  new URL('../../data/common-passwords.txt', import.meta.url),
);

let cache: ReadonlySet<string> | undefined;

const load = (): ReadonlySet<string> => {
  cache ??= new Set(
    readFileSync(commonPasswordsFile, 'utf8')
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line !== ''),
  );
  return cache;
};

export const isCommonPassword = (password: string): boolean => load().has(password.toLowerCase());
