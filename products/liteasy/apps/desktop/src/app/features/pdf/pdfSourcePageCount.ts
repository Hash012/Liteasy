import { loadPdfDocument } from "./pdfDocumentLoader";
/** Explicit full-text additions validate page coverage against the original PDF. */
export async function originalPdfPageCount(bytes: Uint8Array) {
  const task = loadPdfDocument({ data: bytes.slice() });
  try { return (await task.promise).numPages; }
  finally { await task.destroy(); }
}
