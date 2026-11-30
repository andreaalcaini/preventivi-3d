import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { QuoteRecord } from '@/lib/labData';

/**
 * File allegati ai lavori (file slicati, modelli, foto, altro) in data/files/<lavoro>/.
 * I modelli caricati dal portale clienti (modelFiles) compaiono nell'elenco in sola lettura.
 */

export type FileKind = 'model' | 'sliced' | 'image' | 'other';

export interface QuoteFile {
  id: string;
  name: string;
  kind: FileKind;
  size: number;
  mime: string;
  uploadedAt: string;
  uploadedBy: string;
  /** Solo per i modelli del portale: indirizzo del file esistente */
  url?: string;
  readOnly?: boolean;
}

export const MAX_FILE_BYTES = 150 * 1024 * 1024;
const baseDir = path.join(process.cwd(), 'data', 'files');

const safeId = (id: string) => String(id).replace(/[^\w-]/g, '').slice(0, 64);

export function guessKind(name: string, mime = ''): FileKind {
  const n = name.toLowerCase();
  if (n.endsWith('.gcode.3mf') || n.endsWith('.gcode') || n.endsWith('.bgcode')) return 'sliced';
  if (/\.(stl|3mf|step|stp|obj)$/.test(n)) return 'model';
  if (mime.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/.test(n)) return 'image';
  return 'other';
}

function mimeFor(name: string) {
  const n = name.toLowerCase();
  if (n.endsWith('.png')) return 'image/png';
  if (/\.jpe?g$/.test(n)) return 'image/jpeg';
  if (n.endsWith('.webp')) return 'image/webp';
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.3mf')) return 'model/3mf';
  if (n.endsWith('.stl')) return 'model/stl';
  return 'application/octet-stream';
}

/** Elenco: allegati + modelli del portale (id "portal-<n>", sola lettura). */
export function listQuoteFiles(q: QuoteRecord): QuoteFile[] {
  const own = ((q.files as QuoteFile[] | undefined) || []).map(f => ({ ...f }));
  const portal: QuoteFile[] = [];
  const models = (q.modelFiles as Array<{ url: string; fileName?: string }> | undefined) || (q.modelUrl ? [{ url: String(q.modelUrl), fileName: String(q.modelFileName || '') }] : []);
  models.forEach((m, i) => {
    if (!m?.url) return;
    const name = m.fileName || `modello-${i + 1}`;
    portal.push({ id: `portal-${i}`, name, kind: guessKind(name), size: 0, mime: mimeFor(name), uploadedAt: String(q.createdAt || ''), uploadedBy: 'portale', url: m.url, readOnly: true });
  });
  return [...own, ...portal];
}

export function storeQuoteFile(q: QuoteRecord, name: string, data: Buffer, kind: FileKind | undefined, by: string, mime: string): QuoteFile {
  const id = crypto.randomUUID();
  const clean = name.replace(/[\\/]/g, '_').replace(/[^\w.\- ()]/g, '_').slice(0, 160) || 'file';
  const dir = path.join(baseDir, safeId(String(q.id)));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id), data);
  const file: QuoteFile = { id, name: clean, kind: kind || guessKind(clean, mime), size: data.length, mime: mime || mimeFor(clean), uploadedAt: new Date().toISOString(), uploadedBy: by };
  q.files = [...((q.files as QuoteFile[] | undefined) || []), file];
  return file;
}

export function readQuoteFile(q: QuoteRecord, fileId: string): { file: QuoteFile; data: Buffer } | null {
  const file = ((q.files as QuoteFile[] | undefined) || []).find(f => f.id === fileId);
  if (!file) return null;
  const p = path.join(baseDir, safeId(String(q.id)), safeId(fileId));
  if (!fs.existsSync(p)) return null;
  return { file, data: fs.readFileSync(p) };
}

export function deleteQuoteFile(q: QuoteRecord, fileId: string): QuoteFile | null {
  const files = (q.files as QuoteFile[] | undefined) || [];
  const file = files.find(f => f.id === fileId);
  if (!file) return null;
  q.files = files.filter(f => f.id !== fileId);
  const p = path.join(baseDir, safeId(String(q.id)), safeId(fileId));
  if (fs.existsSync(p)) fs.unlinkSync(p);
  return file;
}

/** Copia gli allegati di un lavoro su un altro (duplicazione). */
export function copyQuoteFiles(from: QuoteRecord, to: QuoteRecord) {
  const files = (from.files as QuoteFile[] | undefined) || [];
  const out: QuoteFile[] = [];
  for (const f of files) {
    const src = path.join(baseDir, safeId(String(from.id)), safeId(f.id));
    if (!fs.existsSync(src)) continue;
    const id = crypto.randomUUID();
    const dir = path.join(baseDir, safeId(String(to.id)));
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(src, path.join(dir, id));
    out.push({ ...f, id, uploadedAt: new Date().toISOString() });
  }
  to.files = out;
}
