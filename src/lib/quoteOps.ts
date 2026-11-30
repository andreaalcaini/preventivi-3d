import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { QuoteRecord } from '@/lib/labData';
import {
  readInventoryFile, writeInventoryFile, adjustSpool, adjustHardware, matchHardware,
  type SpoolChange, type HardwareChange, type Actor,
} from '@/lib/inventoryStore';

/**
 * Operazioni sui lavori che toccano il magazzino.
 * Ogni lavoro scaricato tiene in `deduction` quanto è uscito davvero (bobina, grammi, componenti):
 * così una modifica successiva scarica o reintegra solo la differenza, sulla bobina giusta.
 */

export interface Deduction {
  spoolId: string | null;
  grams: number;
  hardware: Array<{ hardwareId: string; qty: number }>;
  at: string;
}

export interface Payment { id: string; amount: number; date: string; method: string; note: string; recordedAt: string; by: string }

export type StockChange = (SpoolChange | HardwareChange);

const num = (v: unknown) => {
  const n = parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? n : 0;
};
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Consumo previsto dal lavoro con i dati attuali. */
export function plannedUsage(q: QuoteRecord, hardwareList = readInventoryFile().hardware): Deduction {
  const qty = Math.max(1, Math.round(num(q.quantity) || 1));
  const hardware: Deduction['hardware'] = [];
  for (const item of (q.extraBom || []) as Array<{ name: string; qty: number | string; hardwareId?: string; code?: string }>) {
    const hw = matchHardware(item, hardwareList);
    if (!hw) continue;
    const used = (num(item.qty) || 1) * qty;
    const existing = hardware.find(h => h.hardwareId === hw.id);
    if (existing) existing.qty += used; else hardware.push({ hardwareId: hw.id, qty: used });
  }
  return {
    spoolId: q.spoolId ? String(q.spoolId) : null,
    grams: round1((num(q.weight) + num(q.purgeWeight)) * qty),
    hardware,
    at: new Date().toISOString(),
  };
}

/** Scarica il magazzino la prima volta (passaggio a in stampa / saldato). */
export function deductForQuote(q: QuoteRecord, actor: Actor): StockChange[] {
  if (q.inventoryDeducted) {
    // Lavori scaricati prima del registro: si assume che sia uscito il consumo previsto attuale
    if (!q.deduction) q.deduction = plannedUsage(q);
    return [];
  }
  const inv = readInventoryFile();
  const plan = plannedUsage(q, inv.hardware);
  const changes: StockChange[] = [];
  const note = `Scarico per "${q.name}"`;
  if (plan.spoolId && plan.grams > 0) {
    const c = adjustSpool(plan.spoolId, -plan.grams, { type: 'scarico_lavoro', quoteId: q.id, note, ...actor }, inv);
    if (c) changes.push(c);
  }
  for (const h of plan.hardware) {
    const c = adjustHardware(h.hardwareId, -h.qty, { type: 'scarico_lavoro', quoteId: q.id, note, ...actor }, inv);
    if (c) changes.push(c);
  }
  writeInventoryFile(inv);
  q.deduction = plan;
  q.inventoryDeducted = true;
  return changes;
}

/**
 * Dopo una modifica di un lavoro già scaricato: scarica o reintegra la differenza.
 * Se cambia la bobina, reintegra tutto sulla vecchia e scarica tutto dalla nuova.
 */
export function reconcileQuoteStock(q: QuoteRecord, actor: Actor): StockChange[] {
  if (!q.inventoryDeducted) return [];
  const inv = readInventoryFile();
  const before = (q.deduction as Deduction | undefined) || plannedUsage(q, inv.hardware);
  const after = plannedUsage(q, inv.hardware);
  const changes: StockChange[] = [];
  const meta = (type: 'scarico_lavoro' | 'reintegro', note: string) => ({ type, quoteId: q.id, note, ...actor });

  if (before.spoolId !== after.spoolId) {
    if (before.spoolId && before.grams > 0) {
      const c = adjustSpool(before.spoolId, before.grams, meta('reintegro', `Reintegro per cambio bobina su "${q.name}"`), inv);
      if (c) changes.push(c);
    }
    if (after.spoolId && after.grams > 0) {
      const c = adjustSpool(after.spoolId, -after.grams, meta('scarico_lavoro', `Scarico per cambio bobina su "${q.name}"`), inv);
      if (c) changes.push(c);
    }
  } else if (after.spoolId) {
    const diff = round1(after.grams - before.grams);
    if (diff) {
      const c = adjustSpool(after.spoolId, -diff, meta(diff > 0 ? 'scarico_lavoro' : 'reintegro', `${diff > 0 ? 'Scarico' : 'Reintegro'} per modifica peso ${before.grams} -> ${after.grams}`), inv);
      if (c) changes.push(c);
    }
  }

  const ids = new Set([...before.hardware.map(h => h.hardwareId), ...after.hardware.map(h => h.hardwareId)]);
  for (const id of ids) {
    const was = before.hardware.find(h => h.hardwareId === id)?.qty || 0;
    const now = after.hardware.find(h => h.hardwareId === id)?.qty || 0;
    const diff = now - was;
    if (diff) {
      const c = adjustHardware(id, -diff, meta(diff > 0 ? 'scarico_lavoro' : 'reintegro', `${diff > 0 ? 'Scarico' : 'Reintegro'} distinta "${q.name}" ${was} -> ${now}`), inv);
      if (c) changes.push(c);
    }
  }
  writeInventoryFile(inv);
  q.deduction = after;
  return changes;
}

/** Restituisce al magazzino quanto scaricato (annullamento del lavoro). */
export function restockQuote(q: QuoteRecord, actor: Actor): StockChange[] {
  if (!q.inventoryDeducted) return [];
  const inv = readInventoryFile();
  const ded = (q.deduction as Deduction | undefined) || plannedUsage(q, inv.hardware);
  const changes: StockChange[] = [];
  const meta = { type: 'reintegro' as const, quoteId: q.id, note: `Reintegro per annullamento di "${q.name}"`, ...actor };
  if (ded.spoolId && ded.grams > 0) {
    const c = adjustSpool(ded.spoolId, ded.grams, meta, inv);
    if (c) changes.push(c);
  }
  for (const h of ded.hardware) {
    const c = adjustHardware(h.hardwareId, h.qty, meta, inv);
    if (c) changes.push(c);
  }
  writeInventoryFile(inv);
  q.deduction = null;
  q.inventoryDeducted = false;
  return changes;
}

/** Ogni modifica aggiorna updatedAt e la versione (per ETag / If-Match). */
export function touchQuote(q: QuoteRecord) {
  q.updatedAt = new Date().toISOString();
  q.version = (Number(q.version) || 1) + 1;
}

export function quoteVersion(q: QuoteRecord) {
  return Number(q.version) || 1;
}

/* ---------------- pagamenti ---------------- */

export function paidAmount(q: QuoteRecord) {
  return Math.round(((q.payments as Payment[] | undefined) || []).reduce((s, p) => s + num(p.amount), 0) * 100) / 100;
}

export function balanceOf(q: QuoteRecord) {
  return Math.round(Math.max(0, num(q.totalCalculated) - paidAmount(q)) * 100) / 100;
}

export function newPayment(input: { amount: unknown; date?: unknown; method?: unknown; note?: unknown }, by: string): Payment | { error: string } {
  const amount = Math.round(num(input.amount) * 100) / 100;
  if (!(amount > 0)) return { error: 'amount deve essere maggiore di zero' };
  const date = typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input.date) ? input.date.slice(0, 10) : new Date().toISOString().slice(0, 10);
  return {
    id: crypto.randomUUID(),
    amount,
    date,
    method: String(input.method || 'contanti').slice(0, 40),
    note: String(input.note || '').slice(0, 300),
    recordedAt: new Date().toISOString(),
    by,
  };
}

/* ---------------- archivio ---------------- */

const archivePath = path.join(process.cwd(), 'data', 'quotes_archive.json');

export function archiveQuote(q: QuoteRecord, by: string, reason: string) {
  let list: unknown[] = [];
  try {
    if (fs.existsSync(archivePath)) list = JSON.parse(fs.readFileSync(archivePath, 'utf-8'));
  } catch { list = []; }
  list.unshift({ ...q, archivedAt: new Date().toISOString(), archivedBy: by, archiveReason: reason });
  fs.writeFileSync(archivePath, JSON.stringify(list, null, 2), 'utf-8');
}
