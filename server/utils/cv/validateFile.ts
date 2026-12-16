// cspell:ignore EOCD eocd
/**
 * What kind of file a CV upload really is, judged by its bytes, never its name or Content-Type
 * (openspec cv-upload, design Layer 2). A Word file is a zip: its central directory is read
 * straight off the buffer and checked before anything is decompressed, so a zip bomb, a nested
 * archive or a renamed spreadsheet never reaches `mammoth`.
 */
import {
  CV_DOCX_RATIO_MIN_BYTES,
  CV_MAX_DOCX_COMPRESSION_RATIO,
  CV_MAX_DOCX_ENTRIES,
  CV_MAX_DOCX_UNCOMPRESSED_BYTES
} from '../../../shared/utils/cvUpload';
import { cvError } from './errors';

export type CvFileKind = 'docx' | 'pdf';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const EOCD_MIN_SIZE = 22;
const CENTRAL_HEADER_SIZE = 46;
const MAX_COMMENT = 0xffff;
const ZIP64_U16 = 0xffff;
const ZIP64_U32 = 0xffffffff;
const ENCRYPTED_FLAG = 0x1;

const NESTED_ARCHIVE = /\.(?:zip|docx|xlsx|pptx|gz|tgz|tar|rar|7z|jar)$/i;

const startsWith = (buffer: Buffer, magic: number[]): boolean =>
  buffer.length >= magic.length && magic.every((byte, index) => buffer[index] === byte);

const findEndOfCentralDirectory = (buffer: Buffer): number => {
  const lowest = Math.max(0, buffer.length - EOCD_MIN_SIZE - MAX_COMMENT);
  for (let offset = buffer.length - EOCD_MIN_SIZE; offset >= lowest; offset--) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      return offset;
    }
  }
  throw cvError('unsafe-archive');
};

const isUnsafeName = (name: string): boolean =>
  name.startsWith('/') ||
  name.includes('\\') ||
  name.split('/').includes('..') ||
  NESTED_ARCHIVE.test(name);

/**
 * Check a Word file's zip structure without decompressing it: one disk, a directory that ends at
 * the end record and holds exactly the entries it counts, at most 200 entries and 25 MB
 * uncompressed, no entry over 100:1, no nested archive or path traversal, no encryption, and a
 * `word/document.xml` (an .xlsx or plain .zip renamed to .docx has none).
 */
export const inspectDocxArchive = (buffer: Buffer): void => {
  if (buffer.length < EOCD_MIN_SIZE) {
    throw cvError('unsafe-archive');
  }
  const eocd = findEndOfCentralDirectory(buffer);
  const disk = buffer.readUInt16LE(eocd + 4);
  const directoryDisk = buffer.readUInt16LE(eocd + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocd + 8);
  const entries = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const directoryOffset = buffer.readUInt32LE(eocd + 16);
  if (
    disk !== 0 ||
    directoryDisk !== 0 ||
    // the ZIP64 marker in any of these fields makes mammoth's zip reader look for a second
    // directory elsewhere; with the per-disk count tied to the total, no field can hold it
    entriesOnDisk !== entries ||
    entries === ZIP64_U16 ||
    directorySize === ZIP64_U32 ||
    directoryOffset === ZIP64_U32 ||
    // mammoth's zip reader shifts where it reads from when the directory stops short of the end
    // record, so the directory must end exactly there for it to read the one checked here
    directoryOffset + directorySize !== eocd
  ) {
    throw cvError('unsafe-archive');
  }
  if (entries > CV_MAX_DOCX_ENTRIES) {
    throw cvError('unsafe-archive');
  }

  let offset = directoryOffset;
  let totalUncompressed = 0;
  let hasDocument = false;
  for (let index = 0; index < entries; index++) {
    if (
      offset + CENTRAL_HEADER_SIZE > eocd ||
      buffer.readUInt32LE(offset) !== CENTRAL_HEADER_SIGNATURE
    ) {
      throw cvError('unsafe-archive');
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const compressed = buffer.readUInt32LE(offset + 20);
    const uncompressed = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const nameEnd = offset + CENTRAL_HEADER_SIZE + nameLength;
    if (nameEnd > eocd || compressed === ZIP64_U32 || uncompressed === ZIP64_U32) {
      throw cvError('unsafe-archive');
    }
    if ((flags & ENCRYPTED_FLAG) !== 0) {
      throw cvError('password-protected');
    }
    const name = buffer.toString('utf8', offset + CENTRAL_HEADER_SIZE, nameEnd);
    totalUncompressed += uncompressed;
    const ratioTooHigh =
      uncompressed > CV_DOCX_RATIO_MIN_BYTES &&
      (compressed === 0 || uncompressed / compressed > CV_MAX_DOCX_COMPRESSION_RATIO);
    if (isUnsafeName(name) || ratioTooHigh || totalUncompressed > CV_MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw cvError('unsafe-archive');
    }
    hasDocument ||= name === 'word/document.xml';
    offset = nameEnd + extraLength + commentLength;
  }
  // that reader also reads every header it finds, whatever the count says, so the counted
  // entries must fill the whole directory
  if (offset !== eocd) {
    throw cvError('unsafe-archive');
  }
  if (!hasDocument) {
    throw cvError('unsupported-file-type');
  }
};

/**
 * The file's real kind, or a 400: a PDF by its `%PDF-` header, a Word file by its zip header plus
 * a safe archive holding `word/document.xml`. Legacy .doc, text, RTF, HTML and anything else are
 * refused.
 */
export const validateCvFile = (buffer: Buffer): CvFileKind => {
  if (startsWith(buffer, PDF_MAGIC)) {
    return 'pdf';
  }
  if (startsWith(buffer, ZIP_MAGIC)) {
    inspectDocxArchive(buffer);
    return 'docx';
  }
  throw cvError('unsupported-file-type');
};
