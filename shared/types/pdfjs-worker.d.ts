// pdfjs-dist ships no types for its worker module. extractText.ts imports it only to hand it to
// pdfjs as `globalThis.pdfjsWorker` (pre-flight 1.2, cv-upload).
declare module 'pdfjs-dist/legacy/build/pdf.worker.mjs' {
  // pdfjs's own export name
  // eslint-disable-next-line @typescript-eslint/naming-convention
  export const WorkerMessageHandler: unknown;
}
