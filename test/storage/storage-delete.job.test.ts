import { describe, expect, it } from 'vitest';
import { createStorageDeleteHandler, documentKey, MemoryStorage } from '../../src/storage/index.js';
import { buildJobContext } from '../helpers/job-context.js';

const context = (payload: Record<string, unknown>) => buildJobContext('storage.delete', payload);

describe('storage.delete job', () => {
  it('deletes the object named in the payload', async () => {
    const storage = new MemoryStorage();
    const key = documentKey('org-1', 'doc-1');
    await storage.put(key, Buffer.from('x'));

    await createStorageDeleteHandler(storage)(context({ key }));

    expect(storage.keys()).toEqual([]);
  });

  it('ignores a missing object', async () => {
    await expect(
      createStorageDeleteHandler(new MemoryStorage())(
        context({ key: documentKey('org-1', 'missing') }),
      ),
    ).resolves.toBeUndefined();
  });

  it('refuses a key outside orgs/', async () => {
    const storage = new MemoryStorage();
    await storage.put('other/key', Buffer.from('x'));

    await expect(
      createStorageDeleteHandler(storage)(context({ key: 'other/key' })),
    ).rejects.toThrow();
    expect(storage.keys()).toEqual(['other/key']);
  });
});
