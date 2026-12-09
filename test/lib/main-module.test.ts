import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { isMainModule } from '../../src/lib/main-module.js';

const originalArgv = process.argv;

describe('main module check', () => {
  afterEach(() => {
    process.argv = originalArgv;
  });

  it('RF-AI-15 matches the entry script by its file URL', () => {
    const script = 'C:/Users/someone/project/scripts/run.ts';
    process.argv = ['node', script];

    expect(isMainModule(pathToFileURL(script).href)).toBe(true);
  });

  it('RF-AI-15 does not match another module', () => {
    process.argv = ['node', 'C:/Users/someone/project/scripts/run.ts'];

    expect(isMainModule(pathToFileURL('C:/Users/someone/project/src/other.ts').href)).toBe(false);
  });

  it('RF-AI-15 does not match when there is no entry script', () => {
    process.argv = ['node'];

    expect(isMainModule('file:///anything.ts')).toBe(false);
  });
});
