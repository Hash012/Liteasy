import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.mjs?url";
import { ensureReadableStreamAsyncIterator } from "./pdfStreamCompatibility";

ensureReadableStreamAsyncIterator();
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export function loadPdfDocument(source: string | Uint8Array | { data: Uint8Array } | { url: string }) {
  // Workers resolve relative URLs against their own script, which may be a blob.
  const root = new URL(import.meta.env.BASE_URL + "pdfjs/", document.baseURI).href;
  const input = typeof source === "string" ? { url: source } : source instanceof Uint8Array ? { data: source } : source;
  return pdfjs.getDocument({
    ...input,
    cMapUrl: root + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: root + "standard_fonts/",
    wasmUrl: root + "wasm/"
  });
}

// PDF.js resolves failed font objects to error strings. Check only fonts used on this page.
export async function hasPdfFontError(page: pdfjs.PDFPageProxy) {
  if (!page.commonObjs || !page.getOperatorList) return false;
  const { fnArray, argsArray } = await page.getOperatorList();
  return fnArray.some((op, i) => {
    if (op !== pdfjs.OPS.setFont) return false;
    const id = argsArray[i][0];
    return page.commonObjs.has(id) && typeof page.commonObjs.get(id) === "string";
  });
}
