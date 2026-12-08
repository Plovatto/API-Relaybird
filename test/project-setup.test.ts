import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readText = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

describe('project setup', () => {
  it('pins in .nvmrc a Node version accepted by package.json engines', () => {
    const nvmrc = readText('.nvmrc').trim();
    const { engines } = JSON.parse(readText('package.json')) as { engines: { node: string } };
    const [major, minor, patch] = nvmrc.split('.').map(Number);
    const accepted = engines.node.split('||').some((range) => {
      const [rMajor, rMinor, rPatch] = range.trim().replace('^', '').split('.').map(Number);
      if (major !== rMajor) return false;
      if ((minor ?? 0) !== (rMinor ?? 0)) return (minor ?? 0) > (rMinor ?? 0);
      return (patch ?? 0) >= (rPatch ?? 0);
    });

    expect(accepted).toBe(true);
  });
});
