import { describe, expect, it } from 'vitest';
import { documentKey, MemoryStorage, organizationPrefix } from '../../src/storage/index.js';

describe('MemoryStorage', () => {
  it('stores, reads and deletes an object', async () => {
    const storage = new MemoryStorage();

    await storage.put('orgs/a/documents/1', Buffer.from('hello'));

    expect((await storage.get('orgs/a/documents/1'))?.toString()).toBe('hello');
    await storage.delete('orgs/a/documents/1');
    expect(await storage.get('orgs/a/documents/1')).toBeUndefined();
  });

  it('overwrites an existing key', async () => {
    const storage = new MemoryStorage();

    await storage.put('orgs/a/documents/1', Buffer.from('old'));
    await storage.put('orgs/a/documents/1', Buffer.from('new'));

    expect((await storage.get('orgs/a/documents/1'))?.toString()).toBe('new');
  });

  it('deletes only the objects under the prefix', async () => {
    const storage = new MemoryStorage();
    await storage.put(documentKey('a', '1'), Buffer.from('x'));
    await storage.put(documentKey('a', '2'), Buffer.from('y'));
    await storage.put(documentKey('b', '1'), Buffer.from('z'));

    await storage.deletePrefix(organizationPrefix('a'));

    expect(storage.keys()).toEqual([documentKey('b', '1')]);
  });

  it('does not fail when deleting a missing key', async () => {
    await expect(new MemoryStorage().delete('orgs/a/documents/missing')).resolves.toBeUndefined();
  });

  it('reports itself as up', async () => {
    expect(await new MemoryStorage().check()).toBe(true);
  });

  it('documentKey builds orgs/{orgId}/documents/{documentId}', () => {
    expect(documentKey('org-1', 'doc-1')).toBe('orgs/org-1/documents/doc-1');
  });
});
