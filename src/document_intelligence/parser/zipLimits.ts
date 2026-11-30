import type JSZip from "jszip";

const MAX_ARCHIVE_ENTRIES = 5_000;
const MAX_ARCHIVE_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_ARCHIVE_TOTAL_BYTES = 80 * 1024 * 1024;

/** Reject archive bombs before any contained file is decompressed. */
export function assertZipWithinLimits(zip: JSZip): void {
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ARCHIVE_ENTRIES) {
    throw new Error("Document archive contains too many entries.");
  }

  let totalBytes = 0;
  for (const entry of entries) {
    const size = (entry as unknown as { _data?: { uncompressedSize?: unknown } })._data?.uncompressedSize;
    if (entry.dir) continue;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 || size > MAX_ARCHIVE_ENTRY_BYTES) {
      throw new Error("Document archive contains an entry that exceeds the extraction limit.");
    }
    totalBytes += size;
    if (totalBytes > MAX_ARCHIVE_TOTAL_BYTES) {
      throw new Error("Document archive exceeds the total extraction limit.");
    }
  }
}
