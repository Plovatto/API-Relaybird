import {
  DeleteObjectsCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../src/config/logger.js';
import { parseEnv } from '../../src/config/env.js';
import { createStorage, MemoryStorage } from '../../src/storage/index.js';
import { createR2Client, R2Storage, type S3Sender } from '../../src/storage/r2-storage.js';
import { validEnvSource } from '../fixtures/env.js';

const stubClient = (responses: unknown[] = []) => {
  const send = vi.fn<S3Sender['send']>();
  for (const response of responses) {
    send.mockResolvedValueOnce(response);
  }
  send.mockResolvedValue({});
  return send;
};

describe('R2Storage', () => {
  it('SEG-13 stored objects never keep the uploaded Content-Type', async () => {
    const send = stubClient();

    await new R2Storage({ send }, 'bucket').put('orgs/a/documents/1', Buffer.from('<html>'));

    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect((command as PutObjectCommand).input).toMatchObject({
      Bucket: 'bucket',
      Key: 'orgs/a/documents/1',
      ContentType: 'application/octet-stream',
      ContentDisposition: 'attachment',
    });
  });

  it('deletePrefix follows continuation tokens and batches 1,000 keys', async () => {
    const page = (from: number, count: number, next?: string) => ({
      Contents: Array.from({ length: count }, (_, index) => ({
        Key: `orgs/a/${String(from + index)}`,
      })),
      IsTruncated: next !== undefined,
      NextContinuationToken: next,
    });
    const send = stubClient([page(0, 1000, 'token-1'), {}, page(1000, 5), {}]);

    await new R2Storage({ send }, 'bucket').deletePrefix('orgs/a/');

    const commands = send.mock.calls.map(([command]) => command);
    expect(commands.map((command) => (command as object).constructor)).toEqual([
      ListObjectsV2Command,
      DeleteObjectsCommand,
      ListObjectsV2Command,
      DeleteObjectsCommand,
    ]);
    expect((commands[2] as ListObjectsV2Command).input.ContinuationToken).toBe('token-1');
    expect((commands[1] as DeleteObjectsCommand).input.Delete?.Objects).toHaveLength(1000);
    expect((commands[3] as DeleteObjectsCommand).input.Delete?.Objects).toHaveLength(5);
  });

  it('deletePrefix does not send a delete when nothing matches', async () => {
    const send = stubClient([{ IsTruncated: false }]);

    await new R2Storage({ send }, 'bucket').deletePrefix('orgs/a/');

    expect(send).toHaveBeenCalledTimes(1);
  });

  it('check reports up when HeadBucket succeeds and down when it fails', async () => {
    const up = stubClient();
    const down = vi.fn<S3Sender['send']>().mockRejectedValue(new Error('unreachable'));

    expect(await new R2Storage({ send: up }, 'bucket').check()).toBe(true);
    expect(up.mock.calls[0]?.[0]).toBeInstanceOf(HeadBucketCommand);
    expect(await new R2Storage({ send: down }, 'bucket').check()).toBe(false);
  });

  it('uses the R2_ENDPOINT override and defaults to the account endpoint', async () => {
    const custom = createR2Client({
      accountId: 'acc',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
      bucket: 'bucket',
      endpoint: 'https://storage.example.com',
    });
    const fallback = createR2Client({
      accountId: 'acc',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
      bucket: 'bucket',
    });

    expect((await custom.config.endpoint?.())?.hostname).toBe('storage.example.com');
    expect((await fallback.config.endpoint?.())?.hostname).toBe('acc.r2.cloudflarestorage.com');
  });

  it('createStorage returns the memory driver when configured', () => {
    const env = parseEnv({ ...validEnvSource(), STORAGE_DRIVER: 'memory' });

    expect(createStorage(env)).toBeInstanceOf(MemoryStorage);
  });

  it('SEG-17 no R2 secret appears in logs or error output', async () => {
    const lines: string[] = [];
    const logger = createLogger({
      level: 'info',
      destination: { write: (line: string) => lines.push(line) },
    });
    const failure = new Error('network down');
    const send = vi.fn<S3Sender['send']>().mockRejectedValue(failure);
    const env = parseEnv(validEnvSource());

    await new R2Storage({ send }, env.R2_BUCKET_NAME)
      .put('orgs/a/documents/1', Buffer.from('x'))
      .catch((error: unknown) => {
        logger.error({ err: error }, 'storage put failed');
      });

    const output = lines.join('\n');
    expect(output).not.toContain(env.R2_SECRET_ACCESS_KEY);
    expect(output).not.toContain(env.R2_ACCESS_KEY_ID);
  });
});
