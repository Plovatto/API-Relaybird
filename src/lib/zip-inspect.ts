const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const CENTRAL_DIRECTORY_HEADER_SIZE = 46;
const MAX_COMMENT_LENGTH = 0xffff;
const UINT16_SENTINEL = 0xffff;
const UINT32_SENTINEL = 0xffffffff;
const ENCRYPTED_FLAG = 0x0001;
const STRONG_ENCRYPTION_FLAG = 0x0040;
const ZIP64_EXTRA_FIELD_ID = 0x0001;

export interface ZipEntry {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  encrypted: boolean;
  zip64: boolean;
}

export type ZipRefusalReason = 'not_zip' | 'truncated' | 'malformed';

export type ZipInspection =
  | {
      ok: true;
      entries: ZipEntry[];
      entryCount: number;
      declaredUncompressedBytes: number;
      zip64: boolean;
      encrypted: boolean;
    }
  | { ok: false; reason: ZipRefusalReason };

const refuse = (reason: ZipRefusalReason): ZipInspection => ({ ok: false, reason });

const findEndOfCentralDirectory = (view: DataView): number => {
  const lowest = Math.max(0, view.byteLength - END_OF_CENTRAL_DIRECTORY_SIZE - MAX_COMMENT_LENGTH);

  for (
    let offset = view.byteLength - END_OF_CENTRAL_DIRECTORY_SIZE;
    offset >= lowest;
    offset -= 1
  ) {
    if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY_SIGNATURE) {
      return offset;
    }
  }

  return -1;
};

const hasZip64ExtraField = (view: DataView, start: number, length: number): boolean => {
  let cursor = start;
  const end = start + length;

  while (cursor + 4 <= end) {
    if (view.getUint16(cursor, true) === ZIP64_EXTRA_FIELD_ID) {
      return true;
    }
    cursor += 4 + view.getUint16(cursor + 2, true);
  }

  return false;
};

export const inspectZip = (bytes: Uint8Array): ZipInspection => {
  if (bytes.byteLength < END_OF_CENTRAL_DIRECTORY_SIZE) {
    return refuse('not_zip');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endOffset = findEndOfCentralDirectory(view);

  if (endOffset < 0) {
    return refuse('not_zip');
  }

  const entryCount = view.getUint16(endOffset + 10, true);
  const directorySize = view.getUint32(endOffset + 12, true);
  const directoryOffset = view.getUint32(endOffset + 16, true);

  const hasZip64Locator =
    endOffset >= ZIP64_LOCATOR_SIZE &&
    view.getUint32(endOffset - ZIP64_LOCATOR_SIZE, true) === ZIP64_LOCATOR_SIGNATURE;

  let zip64 =
    hasZip64Locator ||
    entryCount === UINT16_SENTINEL ||
    directorySize === UINT32_SENTINEL ||
    directoryOffset === UINT32_SENTINEL;

  if (zip64) {
    return {
      ok: true,
      entries: [],
      entryCount,
      declaredUncompressedBytes: 0,
      zip64: true,
      encrypted: false,
    };
  }

  if (directoryOffset + directorySize > endOffset) {
    return refuse('truncated');
  }

  const entries: ZipEntry[] = [];
  let cursor = directoryOffset;
  let declaredUncompressedBytes = 0;
  let encrypted = false;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + CENTRAL_DIRECTORY_HEADER_SIZE > endOffset) {
      return refuse('truncated');
    }

    if (view.getUint32(cursor, true) !== CENTRAL_DIRECTORY_SIGNATURE) {
      return refuse('malformed');
    }

    const flags = view.getUint16(cursor + 8, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const nameStart = cursor + CENTRAL_DIRECTORY_HEADER_SIZE;
    const extraStart = nameStart + nameLength;
    const next = extraStart + extraLength + commentLength;

    if (next > endOffset) {
      return refuse('truncated');
    }

    const entryZip64 =
      compressedSize === UINT32_SENTINEL ||
      uncompressedSize === UINT32_SENTINEL ||
      hasZip64ExtraField(view, extraStart, extraLength);
    const entryEncrypted = (flags & (ENCRYPTED_FLAG | STRONG_ENCRYPTION_FLAG)) !== 0;

    entries.push({
      name: new TextDecoder('utf-8').decode(bytes.subarray(nameStart, extraStart)),
      compressedSize,
      uncompressedSize,
      encrypted: entryEncrypted,
      zip64: entryZip64,
    });

    declaredUncompressedBytes += uncompressedSize;
    zip64 = zip64 || entryZip64;
    encrypted = encrypted || entryEncrypted;
    cursor = next;
  }

  return { ok: true, entries, entryCount, declaredUncompressedBytes, zip64, encrypted };
};
