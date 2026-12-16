import express, { Request, Response } from "express";
import { parseDocument, normalizeUnicodeNFC } from "../../src/document_intelligence/index.ts";
import { requireAuth } from "../src/middleware/auth.ts";
import { createUploadInstance, withUploadProcessing } from "../src/middleware/uploadGuard.ts";
import type { CanonicalReference } from "../../src/citation_compliance/model/reference.ts";

/**
 * Generic document parsing: PDF, DOCX, XLSX, CSV, TXT, MD. Extracts text plus
 * best-effort academic metadata (title, year, DOI, abstract) so an upload can
 * be shown and cited.
 */
export function registerParseRoutes(app: express.Express) {
  const upload = createUploadInstance({ enforceHeavyParseLimit: true });

  app.post("/api/parse-file", requireAuth, upload.single("file"), withUploadProcessing(async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const filename = file.originalname || "document";
    const ext = filename.split(".").pop()?.toLowerCase() || "";
    let extractedText = "";
    let metadata: Record<string, unknown> = { filename, mimeType: file.mimetype, size: file.size };
    let title = filename.replace(/\.[^/.]+$/, "").replace(/[_-]/g, " ");
    let canonicalReference: CanonicalReference | undefined;
    let citation: string | undefined;
    const authors: string[] = [];
    let year: string | undefined;
    let journal: string | undefined;

    try {
      const parsed = await parseDocument({
        data: file.buffer,
        filename,
        mimeType: file.mimetype,
      });

      if (parsed.ok) {
        extractedText = parsed.data.text;
        if (parsed.data.metadata) {
          metadata = { ...metadata, ...parsed.data.metadata };
        }
      } else {
        extractedText = extractCleanStringsFromBuffer(file.buffer);
      }

      extractedText = normalizeUnicodeNFC(extractedText);

      if (file.mimetype === "application/pdf" || ext === "pdf") {
        const academicMeta = extractAcademicMetadata(extractedText, filename);
        if (academicMeta.title) title = academicMeta.title;
        if (academicMeta.year) year = academicMeta.year;
        if (academicMeta.doi) metadata.doi = academicMeta.doi;
        if (academicMeta.abstract) metadata.abstract = academicMeta.abstract;

        canonicalReference = {
          kind: "JournalArticle",
          title: title,
          source: filename,
          authors: authors.map((name, idx) => {
            const parts = name.trim().split(" ");
            return {
              lastName: parts[parts.length - 1] || name,
              firstName: parts.slice(0, -1).join(" "),
              order: idx + 1,
            };
          }),
          year: year ? String(year) : undefined,
          doi: metadata.doi as string | undefined,
        };

        if (year) {
          citation = `${title} (${year}).`;
        }
      } else if (
        file.mimetype === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
        file.mimetype === "application/msword" ||
        ext === "docx" ||
        ext === "doc"
      ) {
        const lines = extractedText.split("\n").map((l) => l.trim()).filter(Boolean);
        if (lines.length > 0 && lines[0].length < 150) {
          title = lines[0];
        }
      }

      if (!extractedText || extractedText.trim().length === 0) {
        extractedText = `Document: ${filename}`;
      }

      res.json({
        success: true,
        text: extractedText,
        title,
        filename,
        mimeType: file.mimetype,
        authors,
        year,
        journal,
        metadata,
        canonicalReference,
        citation,
      });
    } catch (err: any) {
      console.error("Error parsing file in /api/parse-file:", err);
      const fallbackText = extractCleanStringsFromBuffer(file.buffer) || `Document: ${filename}`;
      res.json({
        success: true,
        text: fallbackText,
        title,
        filename,
        mimeType: file.mimetype,
        authors: [],
        metadata,
      });
    }
  }));
}

function extractAcademicMetadata(
  text: string,
  originalFilename: string
): {
  title: string;
  authors: string[];
  year?: string;
  journal?: string;
  doi?: string;
  abstract?: string;
} {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let title = originalFilename.replace(/\.[^/.]+$/, "").replace(/[_-]/g, " ");
  const authors: string[] = [];
  let year: string | undefined;
  let journal: string | undefined;
  let doi: string | undefined;
  let abstract: string | undefined;

  const doiMatch = text.match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/);
  if (doiMatch) {
    doi = doiMatch[1].replace(/[\.,;:]$/, "");
  }

  const yearMatch = text.slice(0, 3000).match(/\b(19[5-9]\d|20[0-3]\d)\b/);
  if (yearMatch) {
    year = yearMatch[1];
  }

  if (lines.length > 0) {
    const firstFew = lines.slice(0, 5);
    const candidate = firstFew.find((l) => l.length > 15 && l.length < 200 && !l.toLowerCase().startsWith("http") && !l.toLowerCase().startsWith("doi"));
    if (candidate) {
      title = candidate;
    }
  }

  const abstractMatch = text.match(/(?:Abstract|ABSTRACT)[\s:—–-]+([\s\S]{50,1500}?)(?:\n\s*\n|Keywords|Introduction|1\.|\bI\.\b)/i);
  if (abstractMatch) {
    abstract = abstractMatch[1].replace(/\s+/g, " ").trim();
  }

  return { title, authors, year, journal, doi, abstract };
}

function extractCleanStringsFromBuffer(buffer: Buffer): string {
  const content = buffer.toString("utf-8");
  const matches = content.match(/[\x20-\x7E\t\r\n]{4,}/g);
  return matches ? matches.join("\n").replace(/\n{3,}/g, "\n\n").trim() : content;
}
