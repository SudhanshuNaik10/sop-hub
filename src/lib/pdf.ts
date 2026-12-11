import { PDFDocument } from "pdf-lib";
import { AppError, invalid } from "./errors";

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** Judged by content only. The filename and the browser's content type are not trusted. */
export async function assertRealPdf(bytes: Buffer) {
  if (bytes.length > MAX_PDF_BYTES) throw new AppError(413, "PDF is larger than 10 MB.");
  const notPdf = invalid("That file is not a valid PDF.");
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw notPdf;
  if (!bytes.subarray(-2048).toString("latin1").includes("%%EOF")) throw notPdf;
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (doc.getPageCount() < 1) throw notPdf;
  } catch {
    throw notPdf;
  }
}
