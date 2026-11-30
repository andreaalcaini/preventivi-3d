import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

/** Stampanti e interventi (data/maintenance.json), stesso formato della pagina Manutenzione. */

export type InterventionType = 'nozzle' | 'lubrificazione' | 'pulizia' | 'cinghie' | 'altro';

export interface MaintenanceLog {
  id: string;
  date: string;
  printerId: string;
  type: InterventionType;
  description: string;
  hoursAtLog: number;
  parts?: Array<{ name: string; qty: number; hardwareId?: string }>;
  by?: string;
}

export interface Printer {
  id: string;
  name: string;
  model: string;
  nozzleType: string;
  totalPrintHours: number;
  nozzleInstalledAtHours: number;
  nozzleLifespanHours: number;
  lastLubricationHours: number;
  lubricationIntervalHours: number;
  lastBeltsCheckHours: number;
  beltsCheckIntervalHours: number;
  status: 'operativa' | 'in_manutenzione' | 'ferma';
  notes?: string;
  logs: MaintenanceLog[];
  createdAt?: string;
  updatedAt?: string;
  version?: number;
}

const filePath = path.join(process.cwd(), 'data', 'maintenance.json');

export function readPrinters(): Printer[] {
  try {
    if (fs.existsSync(filePath)) {
      const p = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (Array.isArray(p)) return p;
    }
  } catch { /* file danneggiato */ }
  return [];
}

export function writePrinters(list: Printer[]) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(list, null, 2), 'utf-8');
}

export function touchPrinter(p: Printer) {
  p.updatedAt = new Date().toISOString();
  p.version = (p.version || 1) + 1;
}

export const STATUSES = ['operativa', 'in_manutenzione', 'ferma'] as const;

export function newPrinter(input: Record<string, unknown>): Printer {
  const hours = Math.max(0, Number(input.totalPrintHours) || 0);
  const now = new Date().toISOString();
  const id = `printer-${crypto.randomUUID()}`;
  return {
    id,
    name: String(input.name || 'Nuova stampante').slice(0, 80),
    model: String(input.model || 'FDM').slice(0, 80),
    nozzleType: String(input.nozzleType || '0.4mm Ottone').slice(0, 60),
    totalPrintHours: hours,
    nozzleInstalledAtHours: hours,
    nozzleLifespanHours: Number(input.nozzleLifespanHours) || 500,
    lastLubricationHours: hours,
    lubricationIntervalHours: Number(input.lubricationIntervalHours) || 250,
    lastBeltsCheckHours: hours,
    beltsCheckIntervalHours: Number(input.beltsCheckIntervalHours) || 500,
    status: STATUSES.includes(input.status as Printer['status']) ? (input.status as Printer['status']) : 'operativa',
    notes: String(input.notes || '').slice(0, 2000),
    logs: [{ id: `log-${crypto.randomUUID()}`, date: new Date().toLocaleDateString('it-IT'), printerId: id, type: 'altro', description: 'Messa in servizio e registrazione stampante', hoursAtLog: hours }],
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

/** Aggiunge ore di stampa (anche frazioni) e restituisce il nuovo totale. */
export function addPrinterHours(printerId: string, hours: number): Printer | null {
  if (!(hours > 0)) return null;
  const list = readPrinters();
  const p = list.find(x => x.id === printerId);
  if (!p) return null;
  p.totalPrintHours = Math.round((Number(p.totalPrintHours) + hours) * 100) / 100;
  touchPrinter(p);
  writePrinters(list);
  return p;
}
