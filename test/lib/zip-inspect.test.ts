import { describe, expect, it } from 'vitest';
import { inspectZip } from '../../src/lib/zip-inspect.js';
import { buildDocx, buildZip } from '../helpers/zip-bytes.js';

describe('zip-inspect', () => {
  it('lists entry names and declared sizes without decompressing', () => {
    const inspection = inspectZip(
      buildZip([
        { name: 'a.txt', content: 'hello' },
        { name: 'dir/b.txt', content: 'world!!', declaredSize: 4000 },
      ]),
    );

    expect(inspection).toMatchObject({
      ok: true,
      entryCount: 2,
      declaredUncompressedBytes: 4005,
      zip64: false,
      encrypted: false,
    });
    expect(inspection.ok && inspection.entries.map((entry) => entry.name)).toEqual([
      'a.txt',
      'dir/b.txt',
    ]);
  });

  it('finds the end record after a trailing comment-free archive', () => {
    expect(inspectZip(buildDocx())).toMatchObject({ ok: true, entryCount: 2 });
  });

  it('flags a ZIP64 locator', () => {
    expect(inspectZip(buildZip([{ name: 'a' }], { zip64Locator: true }))).toMatchObject({
      ok: true,
      zip64: true,
    });
  });

  it('flags an entry with a ZIP64 extra field', () => {
    expect(inspectZip(buildZip([{ name: 'a', zip64Extra: true }]))).toMatchObject({
      ok: true,
      zip64: true,
    });
  });

  it('flags encrypted entries', () => {
    expect(inspectZip(buildZip([{ name: 'a', flags: 1 }]))).toMatchObject({
      ok: true,
      encrypted: true,
    });
  });

  it('refuses bytes without an end record', () => {
    expect(inspectZip(new Uint8Array(100))).toEqual({ ok: false, reason: 'not_zip' });
    expect(inspectZip(new Uint8Array(3))).toEqual({ ok: false, reason: 'not_zip' });
  });

  it('refuses a central directory that runs past the end record', () => {
    expect(inspectZip(buildZip([{ name: 'a' }], { truncateDirectoryBy: 500 }))).toEqual({
      ok: false,
      reason: 'truncated',
    });
  });

  it('refuses a central directory whose header signature is wrong', () => {
    const bytes = buildZip([{ name: 'a', content: 'x' }]);
    const directoryStart = bytes.byteLength - 22 - (46 + 1);
    bytes[directoryStart] = 0;

    expect(inspectZip(bytes)).toEqual({ ok: false, reason: 'malformed' });
  });
});
