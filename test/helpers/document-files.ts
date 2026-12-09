import { crc32 } from 'node:zlib';

const FONT_SIZE = 12;
const LINE_HEIGHT = 14;
const TOP = 720;
const LEFT = 72;

const escapePdfText = (text: string): string => text.replace(/[\\()]/g, '\\$&');

const pageContent = (lines: readonly string[]): string => {
  const shown = lines.map((line) => `(${escapePdfText(line)}) Tj T*`).join('\n');
  return lines.length === 0
    ? ''
    : `BT /F1 ${String(FONT_SIZE)} Tf ${String(LINE_HEIGHT)} TL ${String(LEFT)} ${String(TOP)} Td\n${shown}\nET`;
};

const ENCRYPT_ENTRY = `/Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> >>`;
const FILE_ID = `/ID [<${'00'.repeat(16)}> <${'00'.repeat(16)}>]`;

export const buildPdf = (
  pages: readonly (readonly string[])[],
  options: { encrypted?: boolean } = {},
): Uint8Array => {
  const pageObjectIds = pages.map((_, index) => 4 + index * 2);
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${String(id)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pages.forEach((lines, index) => {
    const contentId = 5 + index * 2;
    const content = pageContent(lines);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(contentId)} 0 R >>`,
      `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
    );
  });

  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xrefOffset = body.length;
  const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`);
  const trailerExtra = options.encrypted ? ` ${ENCRYPT_ENTRY} ${FILE_ID}` : '';
  body +=
    `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n${entries.join('')}` +
    `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R${trailerExtra} >>\nstartxref\n${String(xrefOffset)}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, 'latin1'));
};

const WORD_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const RELATIONSHIPS_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export type DocxPart =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'table'; rows: readonly (readonly string[])[] };

const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;

const docxPartXml = (part: DocxPart): string => {
  switch (part.kind) {
    case 'heading':
      return `<w:p><w:pPr><w:pStyle w:val="Heading${String(part.level)}"/></w:pPr>${run(part.text)}</w:p>`;
    case 'paragraph':
      return `<w:p>${run(part.text)}</w:p>`;
    case 'bullet':
      return `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${run(part.text)}</w:p>`;
    case 'table':
      return `<w:tbl>${part.rows
        .map(
          (row) =>
            `<w:tr>${row.map((cell) => `<w:tc><w:p>${run(cell)}</w:p></w:tc>`).join('')}</w:tr>`,
        )
        .join('')}</w:tbl>`;
  }
};

const headingStyles = [1, 2, 3]
  .map(
    (level) =>
      `<w:style w:type="paragraph" w:styleId="Heading${String(level)}"><w:name w:val="heading ${String(level)}"/></w:style>`,
  )
  .join('');

const zipStored = (files: Readonly<Record<string, string>>): Uint8Array => {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(offset, 42);
    chunks.push(local, nameBytes, data);
    central.push(header, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, centralBytes, end]));
};

export const buildDocx = (parts: readonly DocxPart[]): Uint8Array =>
  zipStored({
    '[Content_Types].xml':
      `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
      '</Types>',
    '_rels/.rels':
      `${XML_HEADER}<Relationships xmlns="${RELATIONSHIPS_NAMESPACE}">` +
      `<Relationship Id="rId1" Type="${OFFICE_RELATIONSHIP}/officeDocument" Target="word/document.xml"/>` +
      '</Relationships>',
    'word/_rels/document.xml.rels':
      `${XML_HEADER}<Relationships xmlns="${RELATIONSHIPS_NAMESPACE}">` +
      `<Relationship Id="rId1" Type="${OFFICE_RELATIONSHIP}/styles" Target="styles.xml"/>` +
      `<Relationship Id="rId2" Type="${OFFICE_RELATIONSHIP}/numbering" Target="numbering.xml"/>` +
      '</Relationships>',
    'word/styles.xml': `${XML_HEADER}<w:styles xmlns:w="${WORD_NAMESPACE}">${headingStyles}</w:styles>`,
    'word/numbering.xml':
      `${XML_HEADER}<w:numbering xmlns:w="${WORD_NAMESPACE}">` +
      '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>' +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
      '</w:numbering>',
    'word/document.xml':
      `${XML_HEADER}<w:document xmlns:w="${WORD_NAMESPACE}"><w:body>` +
      `${parts.map(docxPartXml).join('')}</w:body></w:document>`,
  });
