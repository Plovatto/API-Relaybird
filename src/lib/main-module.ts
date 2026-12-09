import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const isMainModule = (moduleUrl: string): boolean =>
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === moduleUrl;
