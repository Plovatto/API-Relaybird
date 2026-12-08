import type { ObjectStorage } from './types.js';

export class MemoryStorage implements ObjectStorage {
  private readonly objects = new Map<string, Buffer>();

  put(key: string, body: Buffer): Promise<void> {
    this.objects.set(key, Buffer.from(body));
    return Promise.resolve();
  }

  get(key: string): Promise<Buffer | undefined> {
    const stored = this.objects.get(key);
    return Promise.resolve(stored ? Buffer.from(stored) : undefined);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  deletePrefix(prefix: string): Promise<void> {
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) {
        this.objects.delete(key);
      }
    }
    return Promise.resolve();
  }

  check(): Promise<boolean> {
    return Promise.resolve(true);
  }

  keys(): string[] {
    return [...this.objects.keys()];
  }
}
