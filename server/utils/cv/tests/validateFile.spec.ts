// cspell:ignore centrals eocd
import { describe, expect, it, vi } from 'vitest';
import { Document, Packer, Paragraph } from 'docx';
import { PDFDocument } from 'pdf-lib';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { inspectDocxArchive, validateCvFile } = await import('../validateFile');

type Entry = {
  name: string;
  compressed?: number;
  uncompressed?: number;
  flags?: number;
};

/**
 * A zip whose central directory says what each test needs. The validator reads only the central
 * directory, so the local headers carry no data.
 */
const buildZip = (
  entries: Entry[],
  { disk = 0, totalEntries = entries.length, signature = 0x02014b50 } = {}
): Buffer => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    name.copy(local, 30);
    locals.push(local);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(signature, 0);
    central.writeUInt16LE(entry.flags ?? 0, 8);
    central.writeUInt32LE(entry.compressed ?? 100, 20);
    central.writeUInt32LE(entry.uncompressed ?? 200, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(disk, 4);
  eocd.writeUInt16LE(totalEntries, 8);
  eocd.writeUInt16LE(totalEntries, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, eocd]);
};

const DOCUMENT = { name: 'word/document.xml' };
const reasonOf = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (error) {
    return (error as { data?: { reason?: string } }).data?.reason;
  }
  return 'no error';
};

describe('validateCvFile', () => {
  it('recognises a real PDF and a real Word file by their bytes', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    expect(validateCvFile(Buffer.from(await pdf.save()))).toBe('pdf');
    const docx = await Packer.toBuffer(
      new Document({ sections: [{ children: [new Paragraph('Tom Fletcher')] }] })
    );
    expect(validateCvFile(docx)).toBe('docx');
  });

  it.each([
    ['an empty file', Buffer.alloc(0)],
    ['a legacy .doc (OLE2)', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])],
    ['plain text renamed to .pdf', Buffer.from('Just some text pretending to be a PDF')],
    ['RTF', Buffer.from('{\\rtf1\\ansi Hello}')],
    ['a spreadsheet renamed to .docx', buildZip([{ name: 'xl/workbook.xml' }])]
  ])('refuses %s as unsupported', (_label, buffer) => {
    expect(reasonOf(() => validateCvFile(buffer))).toBe('unsupported-file-type');
  });
});

describe('inspectDocxArchive', () => {
  it('passes a small, ordinary Word archive', () => {
    expect(() =>
      inspectDocxArchive(buildZip([{ name: '[Content_Types].xml' }, DOCUMENT]))
    ).not.toThrow();
  });

  it.each([
    ['more than 200 entries', buildZip([DOCUMENT], { totalEntries: 201 })],
    [
      'over 25 MB uncompressed in total',
      buildZip([
        { ...DOCUMENT, compressed: 1_000_000, uncompressed: 20 * 1024 * 1024 },
        { name: 'word/media/a.png', compressed: 1_000_000, uncompressed: 6 * 1024 * 1024 }
      ])
    ],
    ['an entry over 100:1', buildZip([{ ...DOCUMENT, compressed: 1000, uncompressed: 200_000 }])],
    [
      'a large entry stored as zero bytes',
      buildZip([{ ...DOCUMENT, compressed: 0, uncompressed: 20_000 }])
    ],
    ['a nested archive', buildZip([DOCUMENT, { name: 'word/embeddings/inner.zip' }])],
    ['a nested Word file', buildZip([DOCUMENT, { name: 'word/embeddings/x.DOCX' }])],
    ['path traversal', buildZip([DOCUMENT, { name: 'word/../../etc/passwd' }])],
    ['an absolute path', buildZip([DOCUMENT, { name: '/etc/passwd' }])],
    ['a backslash path', buildZip([DOCUMENT, { name: 'word\\document.xml' }])],
    ['a multi-disk archive', buildZip([DOCUMENT], { disk: 1 })],
    ['ZIP64 sizes', buildZip([{ ...DOCUMENT, uncompressed: 0xffffffff }])],
    ['ZIP64 entry count', buildZip([DOCUMENT], { totalEntries: 0xffff })],
    ['a corrupt central directory', buildZip([DOCUMENT], { signature: 0x12345678 })],
    ['a buffer too short for a zip', Buffer.from([0x50, 0x4b, 0x03, 0x04])],
    [
      'no end-of-directory record',
      Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)])
    ]
  ])('refuses %s as unsafe', (_label, buffer) => {
    expect(reasonOf(() => inspectDocxArchive(buffer))).toBe('unsafe-archive');
  });

  it('refuses a directory that claims more entries than it holds', () => {
    const zip = buildZip([DOCUMENT]);
    // the record says two entries; the second header would start inside the end record
    zip.writeUInt16LE(2, zip.length - 22 + 10);
    expect(reasonOf(() => inspectDocxArchive(zip))).toBe('unsafe-archive');
  });

  it('refuses a directory that runs past its end record', () => {
    const zip = buildZip([DOCUMENT]);
    zip.writeUInt32LE(0xfffff, zip.length - 22 + 12);
    expect(reasonOf(() => inspectDocxArchive(zip))).toBe('unsafe-archive');
  });

  // mammoth's zip reader reads every header it finds from the directory's start, whatever the
  // count says, so an entry the count leaves out would be decompressed without being checked
  it('refuses a directory that holds more entries than its record claims', () => {
    const zip = buildZip([
      DOCUMENT,
      { name: 'word/comments.xml', compressed: 1000, uncompressed: 200_000 }
    ]);
    zip.writeUInt16LE(1, zip.length - 22 + 8);
    zip.writeUInt16LE(1, zip.length - 22 + 10);
    expect(reasonOf(() => inspectDocxArchive(zip))).toBe('unsafe-archive');
  });

  // when the directory ends short of the end record, that reader shifts where it reads from, so
  // it would read a different directory from the one checked here
  it('refuses a gap between the directory and its end record', () => {
    const zip = buildZip([DOCUMENT]);
    const padded = Buffer.concat([zip.subarray(0, -22), Buffer.alloc(16), zip.subarray(-22)]);
    expect(reasonOf(() => inspectDocxArchive(padded))).toBe('unsafe-archive');
  });

  // 0xFFFF in any count field puts that reader into ZIP64 mode, where it reads a second, unchecked
  // directory, so the per-disk count must match the total
  it('refuses a per-disk entry count that differs from the total, like the ZIP64 marker', () => {
    for (const perDisk of [0xffff, 2]) {
      const zip = buildZip([DOCUMENT]);
      zip.writeUInt16LE(perDisk, zip.length - 22 + 8);
      expect(reasonOf(() => inspectDocxArchive(zip))).toBe('unsafe-archive');
    }
  });

  it('reports an encrypted entry as password protected', () => {
    expect(reasonOf(() => inspectDocxArchive(buildZip([{ ...DOCUMENT, flags: 1 }])))).toBe(
      'password-protected'
    );
  });

  it('lets a small entry compress well past 100:1', () => {
    expect(() =>
      inspectDocxArchive(buildZip([{ ...DOCUMENT, compressed: 10, uncompressed: 9000 }]))
    ).not.toThrow();
  });
});
