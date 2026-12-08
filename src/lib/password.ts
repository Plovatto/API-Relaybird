import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { Semaphore } from './semaphore.js';

export interface ScryptParams {
  cost: number;
  blockSize: number;
  parallelization: number;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, stored: string): Promise<boolean>;
  verifyDummy(password: string): Promise<false>;
}

export interface PasswordHasherOptions {
  params?: ScryptParams;
  maxConcurrent?: number;
}

export const PRODUCTION_SCRYPT_PARAMS: ScryptParams = {
  cost: 2 ** 16,
  blockSize: 8,
  parallelization: 1,
};

export const SCRYPT_SALT_BYTES = 16;
export const SCRYPT_KEY_BYTES = 64;
export const SCRYPT_MAX_MEMORY_BYTES = 128 * 1024 * 1024;
export const MAX_CONCURRENT_HASHES = 2;

const FORMAT_PREFIX = 'scrypt';
const FORMAT_PARTS = 6;

const deriveKey = (
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(key);
    });
  });

const scryptOptions = ({ cost, blockSize, parallelization }: ScryptParams): ScryptOptions => ({
  N: cost,
  r: blockSize,
  p: parallelization,
  maxmem: SCRYPT_MAX_MEMORY_BYTES,
});

const parseStored = (stored: string) => {
  const parts = stored.split('$');
  if (parts.length !== FORMAT_PARTS || parts[0] !== FORMAT_PREFIX) {
    return undefined;
  }
  const [, cost, blockSize, parallelization, salt, key] = parts;
  const params = {
    cost: Number(cost),
    blockSize: Number(blockSize),
    parallelization: Number(parallelization),
  };
  if (!Object.values(params).every(Number.isSafeInteger)) {
    return undefined;
  }
  return {
    params,
    salt: Buffer.from(salt ?? '', 'base64'),
    key: Buffer.from(key ?? '', 'base64'),
  };
};

export const createPasswordHasher = ({
  params = PRODUCTION_SCRYPT_PARAMS,
  maxConcurrent = MAX_CONCURRENT_HASHES,
}: PasswordHasherOptions = {}): PasswordHasher => {
  const semaphore = new Semaphore(maxConcurrent);

  const hash = (password: string): Promise<string> =>
    semaphore.run(async () => {
      const salt = randomBytes(SCRYPT_SALT_BYTES);
      const key = await deriveKey(password, salt, SCRYPT_KEY_BYTES, scryptOptions(params));
      return [
        FORMAT_PREFIX,
        params.cost,
        params.blockSize,
        params.parallelization,
        salt.toString('base64'),
        key.toString('base64'),
      ].join('$');
    });

  const verify = async (password: string, stored: string): Promise<boolean> => {
    const parsed = parseStored(stored);
    if (!parsed || parsed.key.length === 0) {
      return false;
    }
    try {
      const key = await semaphore.run(() =>
        deriveKey(password, parsed.salt, parsed.key.length, scryptOptions(parsed.params)),
      );
      return timingSafeEqual(key, parsed.key);
    } catch {
      return false;
    }
  };

  const dummyHash = hash(randomBytes(SCRYPT_SALT_BYTES).toString('base64'));
  dummyHash.catch(() => undefined);

  const verifyDummy = async (password: string): Promise<false> => {
    await verify(password, await dummyHash);
    return false;
  };

  return { hash, verify, verifyDummy };
};
