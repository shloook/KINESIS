import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DocumentKind, LibraryDocument } from '@shared/features';

const SUPPORTED_PDF = new Set(['.pdf']);
const SUPPORTED_SHEETS = new Set(['.xlsx', '.xls', '.csv', '.ods']);

export function detectDocumentKind(filePath: string): DocumentKind | null {
  const ext = path.extname(filePath).toLowerCase();
  if (SUPPORTED_PDF.has(ext)) return 'pdf';
  if (SUPPORTED_SHEETS.has(ext)) return 'spreadsheet';
  return null;
}

/**
 * Lightweight heuristic check for encrypted PDF trailer marker (`/Encrypt`).
 * Never writes decrypted data or passwords to disk.
 */
export function detectBufferLocked(kind: DocumentKind, bytes: Buffer): boolean {
  if (kind === 'pdf') {
    return bytes.includes(Buffer.from('/Encrypt', 'ascii'));
  }
  // OOXML encrypted spreadsheets contain EncryptedPackage inside OLE container
  return bytes.includes(Buffer.from('EncryptedPackage', 'utf16le')) || bytes.includes(Buffer.from('EncryptedPackage', 'ascii'));
}

/**
 * Offline Document Library metadata store.
 * Persists strictly metadata (name, path, kind, size, tags, lock flag) — NEVER
 * stores decrypted document bytes or passwords on disk.
 */
export class DocumentLibraryStore {
  private readonly filePath: string;
  private docs: LibraryDocument[] = [];

  constructor(storageDir: string) {
    fs.mkdirSync(storageDir, { recursive: true });
    this.filePath = path.join(storageDir, 'doc-library.json');
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as { docs?: LibraryDocument[] };
        this.docs = Array.isArray(parsed.docs) ? parsed.docs : [];
      }
    } catch {
      this.docs = [];
    }
  }

  private save(): void {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ docs: this.docs }, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
  }

  list(): LibraryDocument[] {
    return [...this.docs].sort((a, b) => (b.lastOpenedAt ?? b.addedAt) - (a.lastOpenedAt ?? a.addedAt));
  }

  private detectPdfLockedFromFd(filePath: string, sizeBytes: number): boolean {
    const fd = fs.openSync(filePath, 'r');
    try {
      const sampleSize = Math.min(65536, sizeBytes);
      const head = Buffer.alloc(sampleSize);
      fs.readSync(fd, head, 0, sampleSize, 0);
      if (detectBufferLocked('pdf', head)) return true;
      if (sizeBytes > sampleSize) {
        const tailStart = Math.max(0, sizeBytes - sampleSize);
        const tailLen = sizeBytes - tailStart;
        const tail = Buffer.alloc(tailLen);
        fs.readSync(fd, tail, 0, tailLen, tailStart);
        if (detectBufferLocked('pdf', tail)) return true;
      }
      return false;
    } finally {
      fs.closeSync(fd);
    }
  }

  registerFile(filePath: string): { doc: LibraryDocument; bytes?: Uint8Array } {
    const resolved = path.resolve(filePath);
    const kind = detectDocumentKind(resolved);
    if (!kind) {
      throw new Error('Unsupported document type. Supported: .pdf, .xlsx, .xls, .csv, .ods');
    }
    const stat = fs.statSync(resolved);
    const raw = kind === 'pdf' ? undefined : fs.readFileSync(resolved);
    const locked = kind === 'pdf'
      ? this.detectPdfLockedFromFd(resolved, stat.size)
      : detectBufferLocked(kind, raw!);

    const existing = this.docs.find((d) => d.filePath === resolved);
    if (existing) {
      existing.sizeBytes = stat.size;
      existing.locked = locked;
      existing.lastOpenedAt = Date.now();
      this.save();
      return { doc: existing, bytes: raw ? new Uint8Array(raw) : undefined };
    }

    const doc: LibraryDocument = {
      id: `doc_${crypto.randomUUID().slice(0, 8)}`,
      name: path.basename(resolved),
      filePath: resolved,
      kind,
      sizeBytes: stat.size,
      tags: [kind === 'pdf' ? 'PDF' : 'Workbook', ...(locked ? ['Encrypted'] : [])],
      locked,
      addedAt: Date.now(),
      lastOpenedAt: Date.now(),
    };
    this.docs = [doc, ...this.docs];
    this.save();
    return { doc, bytes: raw ? new Uint8Array(raw) : undefined };
  }

  readChunk(docId: string, begin: number, end: number): { chunk: Uint8Array; totalBytes: number } {
    const doc = this.docs.find((d) => d.id === docId);
    if (!doc) throw new Error('Document not found in offline library.');
    if (!fs.existsSync(doc.filePath)) throw new Error('Source file was moved or deleted from disk.');
    const stat = fs.statSync(doc.filePath);
    const totalBytes = stat.size;
    const safeBegin = Math.max(0, Math.min(totalBytes, Math.floor(begin)));
    const safeEnd = Math.max(safeBegin, Math.min(totalBytes, Math.floor(end)));
    const len = safeEnd - safeBegin;
    if (len === 0) {
      return { chunk: new Uint8Array(0), totalBytes };
    }
    const buf = Buffer.allocUnsafe(len);
    const fd = fs.openSync(doc.filePath, 'r');
    try {
      const bytesRead = fs.readSync(fd, buf, 0, len, safeBegin);
      doc.sizeBytes = totalBytes;
      doc.lastOpenedAt = Date.now();
      return { chunk: new Uint8Array(buf.subarray(0, bytesRead)), totalBytes };
    } finally {
      fs.closeSync(fd);
    }
  }

  readBuffer(docId: string): { doc: LibraryDocument; bytes: Uint8Array } {
    const doc = this.docs.find((d) => d.id === docId);
    if (!doc) throw new Error('Document not found in offline library.');
    if (!fs.existsSync(doc.filePath)) throw new Error('Source file was moved or deleted from disk.');
    const raw = fs.readFileSync(doc.filePath);
    doc.locked = detectBufferLocked(doc.kind, raw);
    doc.lastOpenedAt = Date.now();
    this.save();
    return { doc, bytes: new Uint8Array(raw) };
  }

  updateTags(docId: string, tags: string[]): LibraryDocument[] {
    const clean = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean))).slice(0, 12);
    this.docs = this.docs.map((d) => (d.id === docId ? { ...d, tags: clean } : d));
    this.save();
    return this.list();
  }

  setLocked(docId: string, locked: boolean): LibraryDocument[] {
    this.docs = this.docs.map((d) => (d.id === docId ? { ...d, locked } : d));
    this.save();
    return this.list();
  }

  remove(docId: string): LibraryDocument[] {
    this.docs = this.docs.filter((d) => d.id !== docId);
    this.save();
    return this.list();
  }
}
