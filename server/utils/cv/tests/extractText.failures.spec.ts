// cspell:ignore xref
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Failures a generated file can't produce: an encrypted PDF and a parser that never finishes.
// pdfjs is faked here; extractText.spec.ts runs the real one.

const { getDocument, destroy } = vi.hoisted(() => ({ getDocument: vi.fn(), destroy: vi.fn() }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ getDocument }));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.mjs', () => ({ WorkerMessageHandler: {} }));

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { readCvFile } = await import('../extractText');

const PDF = (): Buffer => Buffer.from('%PDF-1.7 fake');
const reasonOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => 'no error',
    (error: { statusCode?: number; data?: { reason?: string } }) =>
      `${error.statusCode} ${error.data?.reason}`
  );

beforeEach(() => {
  vi.clearAllMocks();
  destroy.mockResolvedValue(undefined);
});

describe('readCvFile failures', () => {
  it('reports a password-protected PDF and shuts the parser down', async () => {
    const failed = Promise.reject(
      Object.assign(new Error('needs a password'), { name: 'PasswordException' })
    );
    failed.catch(() => undefined);
    getDocument.mockReturnValue({ promise: failed, destroy });
    expect(await reasonOf(readCvFile(PDF()))).toBe('400 password-protected');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('gives up with a 503 after the timeout and shuts the parser down', async () => {
    getDocument.mockReturnValue({ promise: new Promise(() => undefined), destroy });
    const buffer = PDF();
    expect(await reasonOf(readCvFile(buffer, { timeoutMs: 5 }))).toBe('503 processing-timeout');
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(buffer.every((byte) => byte === 0)).toBe(true);
  });

  it('still answers when shutting the parser down fails', async () => {
    destroy.mockRejectedValue(new Error('already gone'));
    const failed = Promise.reject(new Error('bad xref'));
    failed.catch(() => undefined);
    getDocument.mockReturnValue({ promise: failed, destroy });
    expect(await reasonOf(readCvFile(PDF()))).toBe('400 corrupt-file');
  });

  it('reports a PDF that opens but has a damaged page as corrupt', async () => {
    getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({
          view: [0, 0, 595, 842],
          getTextContent: async (): Promise<never> => Promise.reject(new Error('bad stream')),
          cleanup: vi.fn()
        })
      }),
      destroy
    });
    expect(await reasonOf(readCvFile(PDF()))).toBe('400 corrupt-file');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('reads a page whose items carry no height from their transform', async () => {
    const text = 'Senior software engineer with ten years building payment systems at scale';
    const page = {
      view: [0, 0, 595, 842],
      getTextContent: async (): Promise<{ items: object[] }> => ({
        items: [
          { str: text, transform: [12, 0, 0, 12, 40, 780], width: 400, height: 0 },
          { type: 'beginMarkedContent' }
        ]
      }),
      cleanup: vi.fn()
    };
    getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 1, getPage: async () => page }),
      destroy
    });
    const result = await readCvFile(PDF());
    expect(result.text).toBe(text);
    expect(page.cleanup).toHaveBeenCalled();
  });
});
