export interface ZipEntryInput {
  name: string;
  content?: string;
  declaredSize?: number;
  flags?: number;
  zip64Extra?: boolean;
}

export interface ZipBuildOptions {
  zip64Locator?: boolean;
  truncateDirectoryBy?: number;
}

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_RECORD_SIZE = 22;

const concat = (parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }

  return output;
};

export const buildZip = (inputs: ZipEntryInput[], options: ZipBuildOptions = {}): Uint8Array => {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const input of inputs) {
    const name = encoder.encode(input.name);
    const content = encoder.encode(input.content ?? '');
    const size = input.declaredSize ?? content.byteLength;
    const flags = input.flags ?? 0;
    const extra = input.zip64Extra
      ? new Uint8Array([0x01, 0x00, 0x08, 0x00, 0, 0, 0, 0, 0, 0, 0, 0])
      : new Uint8Array(0);

    const local = new Uint8Array(LOCAL_HEADER_SIZE + name.byteLength + content.byteLength);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, flags, true);
    localView.setUint32(18, content.byteLength, true);
    localView.setUint32(22, size, true);
    localView.setUint16(26, name.byteLength, true);
    local.set(name, LOCAL_HEADER_SIZE);
    local.set(content, LOCAL_HEADER_SIZE + name.byteLength);

    const central = new Uint8Array(CENTRAL_HEADER_SIZE + name.byteLength + extra.byteLength);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, flags, true);
    centralView.setUint32(20, content.byteLength, true);
    centralView.setUint32(24, size, true);
    centralView.setUint16(28, name.byteLength, true);
    centralView.setUint16(30, extra.byteLength, true);
    centralView.setUint32(42, localOffset, true);
    central.set(name, CENTRAL_HEADER_SIZE);
    central.set(extra, CENTRAL_HEADER_SIZE + name.byteLength);

    localParts.push(local);
    centralParts.push(central);
    localOffset += local.byteLength;
  }

  const locals = concat(localParts);
  const directory = concat(centralParts);
  const locator = options.zip64Locator ? new Uint8Array(20) : new Uint8Array(0);

  if (options.zip64Locator) {
    new DataView(locator.buffer).setUint32(0, 0x07064b50, true);
  }

  const end = new Uint8Array(END_RECORD_SIZE);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, inputs.length, true);
  endView.setUint16(10, inputs.length, true);
  endView.setUint32(12, directory.byteLength + (options.truncateDirectoryBy ?? 0), true);
  endView.setUint32(16, locals.byteLength, true);

  return concat([locals, directory, locator, end]);
};

export const buildDocx = (extra: ZipEntryInput[] = []): Uint8Array =>
  buildZip([
    { name: '[Content_Types].xml', content: '<Types/>' },
    { name: 'word/document.xml', content: '<w:document/>' },
    ...extra,
  ]);
