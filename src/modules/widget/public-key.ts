import { randomInt } from 'node:crypto';
import { WIDGET_PUBLIC_KEY } from '../../config/widget.js';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const PUBLIC_KEY_PATTERN = new RegExp(
  `^${WIDGET_PUBLIC_KEY.prefix}[0-9A-Za-z]{${String(WIDGET_PUBLIC_KEY.randomLength)}}$`,
);

export const generatePublicKey = (): string => {
  const random = Array.from({ length: WIDGET_PUBLIC_KEY.randomLength }, () =>
    BASE62.charAt(randomInt(BASE62.length)),
  ).join('');
  return `${WIDGET_PUBLIC_KEY.prefix}${random}`;
};

export const isPublicKey = (value: string): boolean => PUBLIC_KEY_PATTERN.test(value);
