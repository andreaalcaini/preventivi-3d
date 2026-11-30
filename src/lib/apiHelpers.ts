import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import type { RequestActor } from '@/lib/requestActor';

/* ---------------- risposte ---------------- */

export const err = (status: number, message: string, extra?: Record<string, unknown>) =>
  NextResponse.json({ error: message, ...(extra || {}) }, { status });

export const unauthorized = () => err(401, 'Non autorizzato');

/* ---------------- versioni (ETag / If-Match) ---------------- */

export function etagOf(id: string, version: number | undefined) {
  return `W/"${id}-${version || 1}"`;
}

/** Risposta JSON con ETag della risorsa. */
export function withEtag(body: object, id: string, version: number | undefined, status = 200) {
  return NextResponse.json(body, { status, headers: { ETag: etagOf(id, version) } });
}

/**
 * Concorrenza ottimistica: se la richiesta porta If-Match (ETag o numero di versione) e non coincide
 * con la versione attuale risponde 409. Senza If-Match la modifica passa.
 */
export function checkIfMatch(request: NextRequest, id: string, version: number | undefined) {
  const h = request.headers.get('if-match');
  if (!h || h.trim() === '*') return null;
  const wanted = h.split(',').map(x => x.trim().replace(/^W\//, '').replace(/"/g, ''));
  const current = [`${id}-${version || 1}`, String(version || 1)];
  if (wanted.some(w => current.includes(w))) return null;
  return err(409, 'La risorsa è stata modificata nel frattempo: rileggila e riprova', { currentVersion: version || 1, etag: etagOf(id, version) });
}

/* ---------------- idempotenza ---------------- */

const idemPath = path.join(process.cwd(), 'data', 'idempotency.json');
const IDEM_TTL = 24 * 3600_000;

interface IdemEntry { key: string; at: number; status: number; body: unknown; hash: string }

function readIdem(): IdemEntry[] {
  try {
    if (fs.existsSync(idemPath)) {
      const all = JSON.parse(fs.readFileSync(idemPath, 'utf-8')) as IdemEntry[];
      return all.filter(e => Date.now() - e.at < IDEM_TTL);
    }
  } catch { /* file danneggiato */ }
  return [];
}

/**
 * POST idempotenti: con l'header Idempotency-Key una richiesta ripetuta (stessa chiave, stesso chiamante)
 * restituisce la risposta della prima volta invece di creare un doppione. Validità 24 ore.
 */
export async function idempotent(
  request: NextRequest,
  actor: RequestActor,
  bodyText: string,
  handler: () => Promise<NextResponse>,
): Promise<NextResponse> {
  const raw = request.headers.get('idempotency-key')?.trim();
  if (!raw) return handler();
  if (raw.length > 200) return err(400, 'Idempotency-Key troppo lunga (massimo 200 caratteri)');
  const key = `${actor.principal}:${request.method}:${request.nextUrl.pathname}:${raw}`;
  const hash = crypto.createHash('sha256').update(bodyText).digest('hex');
  const entries = readIdem();
  const found = entries.find(e => e.key === key);
  if (found) {
    if (found.hash !== hash) return err(409, 'Idempotency-Key già usata con un corpo diverso');
    return NextResponse.json(found.body, { status: found.status, headers: { 'Idempotent-Replayed': 'true' } });
  }
  const res = await handler();
  if (res.status < 500) {
    const body = await res.clone().json().catch(() => null);
    const dir = path.dirname(idemPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(idemPath, JSON.stringify([...entries, { key, at: Date.now(), status: res.status, body, hash }].slice(-5000)), 'utf-8');
  }
  return res;
}

/** Legge il corpo JSON una volta sola (serve anche all'idempotenza). */
export async function readJsonBody(request: NextRequest): Promise<{ text: string; json: Record<string, unknown> | null }> {
  const text = await request.text().catch(() => '');
  if (!text) return { text: '', json: null };
  try {
    const parsed = JSON.parse(text);
    return { text, json: parsed && typeof parsed === 'object' ? parsed : null };
  } catch {
    return { text, json: null };
  }
}

/* ---------------- numeri ---------------- */

export function numField(v: unknown, opts: { min?: number; max?: number; int?: boolean } = {}): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  const c = Math.min(opts.max ?? 1e9, Math.max(opts.min ?? 0, n));
  return opts.int ? Math.round(c) : c;
}
