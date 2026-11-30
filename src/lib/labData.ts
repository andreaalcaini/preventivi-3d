import fs from 'fs';
import path from 'path';
import { activeInventory } from '@/lib/inventoryStore';

/** Accesso server-side ai file dati del laboratorio, usato dall'API v1 per le integrazioni. */

const dataDir = path.join(process.cwd(), 'data');
const quotesPath = path.join(dataDir, 'quotes.json');

export const JOB_STATUSES = ['richiesta', 'in_attesa', 'in_stampa', 'pronto', 'saldato'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export interface QuoteRecord {
  id: string;
  name: string;
  clientName?: string;
  clientContact?: string;
  material?: string;
  spoolId?: string;
  weight?: number | string;
  purgeWeight?: number | string;
  hours?: number | string;
  mins?: number | string;
  quantity?: number;
  extraBom?: Array<{ name: string; qty: number | string; cost?: number }>;
  savedAt?: string;
  totalCalculated?: number;
  estimatedProfit?: number;
  status?: JobStatus;
  inventoryDeducted?: boolean;
  [key: string]: unknown;
}

function readJson<T>(file: string, fallback: T): T {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown) {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf-8');
}

export function readQuotes(): QuoteRecord[] {
  const quotes = readJson<QuoteRecord[]>(quotesPath, []);
  return Array.isArray(quotes) ? quotes : [];
}

export function writeQuotes(quotes: QuoteRecord[]) {
  writeJson(quotesPath, quotes);
}

/** Magazzino senza le voci archiviate (lettura). Le scritture passano da inventoryStore, che registra i movimenti. */
export function readInventory() {
  return activeInventory();
}

/** Vista compatta di un preventivo, pensata per agenti AI e automazioni. */
export function summarizeQuote(q: QuoteRecord) {
  return {
    id: q.id,
    name: q.name,
    clientName: q.clientName || '',
    clientContact: q.clientContact || '',
    material: q.material || '',
    quantity: Number(q.quantity) || 1,
    weightGrams: parseFloat(String(q.weight ?? 0)) || 0,
    printTimeMinutes: (Number(q.hours) || 0) * 60 + (Number(q.mins) || 0),
    total: Math.round((Number(q.totalCalculated) || 0) * 100) / 100,
    status: q.status || 'in_attesa',
    savedAt: q.savedAt || '',
  };
}
