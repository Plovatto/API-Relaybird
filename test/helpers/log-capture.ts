import { Writable } from 'node:stream';

export const captureLines = () => {
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString('utf8'));
      callback();
    },
  });
  return { destination, raw: () => chunks.join('') };
};
