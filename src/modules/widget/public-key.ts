import { randomInt } from 'node:crypto';
import { WIDGET_PUBLIC_KEY } from '../../config/widget.js';

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export const generatePublicKey = (): string => {
  const random = Array.from({ length: WIDGET_PUBLIC_KEY.randomLength }, () =>
    BASE62.charAt(randomInt(BASE62.length)),
  ).join('');
  return `${WIDGET_PUBLIC_KEY.prefix}${random}`;
};
