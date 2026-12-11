const CONTROL_CHARACTERS = /\p{Cc}/gu;

export const toResponseExcerpt = (text: string, maxBytes: number): string => {
  let excerpt = '';
  let bytes = 0;
  for (const character of text.replace(CONTROL_CHARACTERS, '')) {
    const size = Buffer.byteLength(character);
    if (bytes + size > maxBytes) break;
    excerpt += character;
    bytes += size;
  }
  return excerpt;
};
