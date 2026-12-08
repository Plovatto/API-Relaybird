import { describe, expect, it } from 'vitest';
import {
  createPasswordHasher,
  PRODUCTION_SCRYPT_PARAMS,
  SCRYPT_KEY_BYTES,
  SCRYPT_SALT_BYTES,
} from '../../src/lib/password.js';

const fast = () =>
  createPasswordHasher({ params: { cost: 2 ** 10, blockSize: 8, parallelization: 1 } });

describe('password hasher', () => {
  it('SEG-03 production hasher uses scrypt N=65536 r=8 p=1 with a per-user salt', async () => {
    const stored = await createPasswordHasher().hash('correct horse battery');

    const [prefix, cost, blockSize, parallelization, salt, key] = stored.split('$');
    expect(PRODUCTION_SCRYPT_PARAMS).toEqual({ cost: 65536, blockSize: 8, parallelization: 1 });
    expect([prefix, cost, blockSize, parallelization]).toEqual(['scrypt', '65536', '8', '1']);
    expect(Buffer.from(salt ?? '', 'base64')).toHaveLength(SCRYPT_SALT_BYTES);
    expect(Buffer.from(key ?? '', 'base64')).toHaveLength(SCRYPT_KEY_BYTES);
  });

  it('gives different hashes for the same password', async () => {
    const hasher = fast();

    const [first, second] = await Promise.all([
      hasher.hash('same-password'),
      hasher.hash('same-password'),
    ]);

    expect(first).not.toBe(second);
  });

  it('accepts the right password and rejects a wrong one', async () => {
    const hasher = fast();
    const stored = await hasher.hash('right-password');

    expect(await hasher.verify('right-password', stored)).toBe(true);
    expect(await hasher.verify('wrong-password', stored)).toBe(false);
  });

  it('verifies a hash made with other parameters using the parameters it stores', async () => {
    const stored = await fast().hash('right-password');

    expect(await createPasswordHasher().verify('right-password', stored)).toBe(true);
  });

  it('rejects malformed stored hashes', async () => {
    const hasher = fast();

    expect(await hasher.verify('x', '')).toBe(false);
    expect(await hasher.verify('x', 'bcrypt$1$2$3$4$5')).toBe(false);
    expect(await hasher.verify('x', 'scrypt$3$8$1$AAAA$AAAA')).toBe(false);
  });

  it('SEG-03 dummy verification runs a real derivation and always answers false', async () => {
    const hasher = fast();

    expect(await hasher.verifyDummy('anything')).toBe(false);
  });
});
