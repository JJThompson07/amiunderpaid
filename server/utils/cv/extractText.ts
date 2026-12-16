/**
 * Text from an uploaded CV, read in memory and never written anywhere (openspec cv-upload, design
 * Layers 1 and 3). Word files go through `mammoth`, PDFs through `pdfjs-dist` with the positioned
 * text put in reading order by `pdfLayout.ts`. Page breaks are kept as `CV_PAGE_BREAK`.
 */
import mammoth from 'mammoth';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentLoadingTask, PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import {
  CV_MAX_PDF_PAGES,
  CV_MAX_TEXT_LENGTH,
  CV_MIN_TEXT_LENGTH,
  CV_PAGE_BREAK,
  CV_PARSE_TIMEOUT_MS
} from '../../../shared/utils/cvUpload';
import { cvError } from './errors';
import { extractPdfPageLines } from './pdfLayout';
import type { CvFileKind } from './validateFile';
import { validateCvFile } from './validateFile';
import type { PositionedText } from './pdfLayout';

// In Node, pdfjs runs its worker on the main thread and would load it with a dynamic import that
// Vercel's file tracing can't follow, so production would ship without it (pre-flight 1.2).
// Handing pdfjs the module here makes the import static, and pdfjs checks this global first.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

export type CvText = {
  /** The CV's text, with `CV_PAGE_BREAK` between PDF pages. */
  text: string;
  /** PDF pages, or null for a Word file (it has no fixed pages). */
  pageCount: number | null;
};

/** Normalise line endings, trim line ends and collapse runs of blank lines. */
const tidy = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// The zip check reads only the archive's index, so a damaged compressed part still reaches mammoth
const extractDocx = async (buffer: Buffer): Promise<CvText> => {
  let result;
  try {
    result = await mammoth.extractRawText({ buffer });
  } catch {
    throw cvError('corrupt-file');
  }
  return { text: tidy(result.value), pageCount: null };
};

type ContentItem = Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items'][number];
type TextItem = Extract<ContentItem, { str: string }>;

const isTextItem = (item: ContentItem): item is TextItem => 'str' in item;

const extractPdf = async (
  data: Uint8Array,
  onTask: (task: PDFDocumentLoadingTask) => void
): Promise<CvText> => {
  // pdfjs-dist 6 has no code-evaluation path (`isEvalSupported` was removed with it), and PDF
  // scripting stays off unless `enableScripting: true` is passed
  const task = getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });
  onTask(task);
  let pdf;
  try {
    pdf = await task.promise;
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    throw cvError(name === 'PasswordException' ? 'password-protected' : 'corrupt-file');
  }
  if (pdf.numPages > CV_MAX_PDF_PAGES) {
    throw cvError('too-many-pages');
  }
  const pages: string[] = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    let page;
    let content;
    try {
      // a PDF can open cleanly and still have a damaged page
      page = await pdf.getPage(number);
      content = await page.getTextContent();
    } catch {
      throw cvError('corrupt-file');
    }
    const [x0, y0, x1, y1] = page.view as [number, number, number, number];
    const items: PositionedText[] = content.items.filter(isTextItem).map((item) => ({
      str: item.str,
      x: Number(item.transform[4]) - x0,
      y: Number(item.transform[5]) - y0,
      width: item.width,
      height: item.height || Math.abs(Number(item.transform[3]))
    }));
    pages.push(tidy(extractPdfPageLines(items, x1 - x0, y1 - y0)));
    page.cleanup();
  }
  return { text: pages.join(`\n${CV_PAGE_BREAK}\n`), pageCount: pdf.numPages };
};

const checkLength = ({ text, pageCount }: CvText): CvText => {
  if (text.replace(/\s/g, '').length < CV_MIN_TEXT_LENGTH) {
    throw cvError('no-extractable-text');
  }
  if (text.length > CV_MAX_TEXT_LENGTH) {
    throw cvError('text-too-long');
  }
  return { text, pageCount };
};

/**
 * Check an uploaded CV's bytes and read its text, within `timeoutMs`. Whatever happens, the
 * parser is shut down and the upload's bytes (and pdfjs's copy) are overwritten with zeros before
 * this returns, so nothing of the file outlives the request in our hands.
 *
 * The timeout is a race: pdfjs runs on the main thread, so it fires between pdfjs's async steps,
 * not during one long synchronous step. The page and size caps bound that work.
 */
export const readCvFile = async (
  buffer: Buffer,
  { timeoutMs = CV_PARSE_TIMEOUT_MS }: { timeoutMs?: number } = {}
): Promise<CvText & { kind: CvFileKind }> => {
  let task: PDFDocumentLoadingTask | null = null;
  let pdfData: Uint8Array | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const kind = validateCvFile(buffer);
    const work = async (): Promise<CvText> => {
      if (kind === 'docx') {
        return extractDocx(buffer);
      }
      pdfData = new Uint8Array(buffer);
      return extractPdf(pdfData, (created) => {
        task = created;
      });
    };
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(cvError('processing-timeout')), timeoutMs);
    });
    const running = work();
    // after a timeout the work may still fail; nothing is waiting for it by then
    running.catch(() => undefined);
    const result = await Promise.race([running, timeout]);
    return { ...checkLength(result), kind };
  } finally {
    clearTimeout(timer);
    await (task as PDFDocumentLoadingTask | null)?.destroy().catch(() => undefined);
    // pdfjs takes over (detaches) the copy it was given, and destroy() releases it; it can only
    // be zeroed here if pdfjs never took it
    const copy = pdfData as Uint8Array | null;
    if (copy && copy.byteLength > 0) {
      copy.fill(0);
    }
    buffer.fill(0);
  }
};
