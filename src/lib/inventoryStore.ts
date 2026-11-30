import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { SPOOL_TARE_PRESETS } from '@/data/spoolTares';
import { emitWebhook } from '@/lib/webhooks';

/**
 * Magazzino lato server: bobine, componenti, tipi di bobina (tare) e registro dei movimenti.
 * Ogni variazione di quantità passa da qui e lascia un movimento con saldo, motivo, lavoro e autore.
 */

export interface Spool {
  id: string;
  brand: string;
  material: string;
  color: string;
  colorHex?: string;
  cost: number;
  weightTotal: number;
  weightRemaining: number;
  spoolTypeId?: string | null;
  /** Compatibilità con la pagina Magazzino: tara e nome del tipo, allineati al tipo di bobina */
  spoolTare?: number | null;
  spoolType?: string | null;
  notes?: string;
  archived?: boolean;
  createdAt?: string;
  updatedAt?: string;
  version?: number;
  [key: string]: unknown;
}

export interface Hardware {
  id: string;
  name: string;
  code?: string;
  qty: number;
  cost: number;
  minQty?: number;
  archived?: boolean;
  createdAt?: string;
  updatedAt?: string;
  version?: number;
  [key: string]: unknown;
}

export interface SpoolType {
  id: string;
  name: string;
  brand: string;
  tareGrams: number;
  material: 'plastica' | 'cartone' | 'riutilizzabile' | 'altro';
  reusable: boolean;
  description?: string;
}

export type MovementType = 'scarico_lavoro' | 'reintegro' | 'pesata' | 'correzione_manuale' | 'nuova_bobina' | 'nuovo_componente' | 'scarto' | 'archiviazione';

export interface Movement {
  id: string;
  date: string;
  spoolId?: string;
  hardwareId?: string;
  deltaGrams?: number;
  deltaQty?: number;
  balanceAfter: number;
  type: MovementType;
  quoteId?: string;
  user?: string;
  apiKey?: string;
  note?: string;
}

export interface Actor { user?: string; apiKey?: string }

const dataDir = path.join(process.cwd(), 'data');
const invPath = path.join(dataDir, 'inventory.json');
const typesPath = path.join(dataDir, 'spool_types.json');
const movPath = path.join(dataDir, 'inventory_movements.json');
const quotesPath = path.join(dataDir, 'quotes.json');
const MAX_MOVEMENTS = 20000;
export const LOW_STOCK_GRAMS = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readJson<T>(file: string, fallback: T): T {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  } catch { /* file danneggiato */ }
  return fallback;
}

function writeJson(file: string, value: unknown) {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

/* ---------------- tipi di bobina ---------------- */

const MATERIAL_MAP: Record<string, SpoolType['material']> = { plastic: 'plastica', cardboard: 'cartone', reusable: 'riutilizzabile', other: 'altro' };

export function readSpoolTypes(): SpoolType[] {
  const saved = readJson<SpoolType[] | null>(typesPath, null);
  if (Array.isArray(saved)) return saved;
  const seeded: SpoolType[] = SPOOL_TARE_PRESETS.map(p => ({
    id: p.id,
    name: `${p.brand} - ${p.model}`,
    brand: p.brand,
    tareGrams: p.tareWeight,
    material: MATERIAL_MAP[p.materialType] || 'altro',
    reusable: p.materialType === 'reusable',
    description: p.description,
  }));
  writeJson(typesPath, seeded);
  return seeded;
}

export function writeSpoolTypes(types: SpoolType[]) {
  writeJson(typesPath, types);
}

export function tareOf(spool: Spool, types = readSpoolTypes()): number | null {
  const t = spool.spoolTypeId ? types.find(x => x.id === spool.spoolTypeId) : null;
  if (t) return t.tareGrams;
  return typeof spool.spoolTare === 'number' && spool.spoolTare >= 0 ? spool.spoolTare : null;
}

/* ---------------- lettura e migrazioni ---------------- */

export interface InventoryFile { spools: Spool[]; hardware: Hardware[] }

/**
 * Migrazioni idempotenti: ID non-UUID (es. "1") sostituiti ovunque, tipo di bobina collegato al catalogo
 * quando il nome coincide, date e versione inizializzate.
 */
export function readInventoryFile(): InventoryFile {
  const inv = readJson<InventoryFile>(invPath, { spools: [], hardware: [] });
  inv.spools = Array.isArray(inv.spools) ? inv.spools : [];
  inv.hardware = Array.isArray(inv.hardware) ? inv.hardware : [];
  let changed = false;
  const renamed = new Map<string, string>();
  const types = readSpoolTypes();

  for (const s of inv.spools) {
    if (!UUID.test(String(s.id))) {
      const fresh = crypto.randomUUID();
      renamed.set(String(s.id), fresh);
      s.id = fresh;
      changed = true;
    }
    if (s.spoolTypeId === undefined) {
      const label = String(s.spoolType || '').toLowerCase();
      const match = label ? types.find(t => label.startsWith(t.name.toLowerCase())) : undefined;
      s.spoolTypeId = match?.id ?? null;
      changed = true;
    }
    if (!s.version) { s.version = 1; s.createdAt ||= new Date().toISOString(); s.updatedAt ||= s.createdAt; changed = true; }
  }
  for (const h of inv.hardware) {
    if (!UUID.test(String(h.id))) { h.id = crypto.randomUUID(); changed = true; }
    if (!h.version) { h.version = 1; h.createdAt ||= new Date().toISOString(); h.updatedAt ||= h.createdAt; changed = true; }
  }

  if (renamed.size) {
    // I lavori che citavano il vecchio ID puntano al nuovo
    const quotes = readJson<Array<Record<string, unknown>>>(quotesPath, []);
    let qChanged = false;
    for (const q of quotes) {
      const nid = renamed.get(String(q.spoolId));
      if (nid) { q.spoolId = nid; qChanged = true; }
      const ded = q.deduction as { spoolId?: string } | undefined;
      if (ded?.spoolId && renamed.get(ded.spoolId)) { ded.spoolId = renamed.get(ded.spoolId); qChanged = true; }
    }
    if (qChanged) writeJson(quotesPath, quotes);
  }
  if (changed) writeJson(invPath, inv);
  return inv;
}

export function writeInventoryFile(inv: InventoryFile) {
  writeJson(invPath, inv);
}

/* ---------------- movimenti ---------------- */

export function readMovements(): Movement[] {
  const m = readJson<Movement[]>(movPath, []);
  return Array.isArray(m) ? m : [];
}

export function logMovements(items: Array<Omit<Movement, 'id' | 'date'>>) {
  if (!items.length) return [];
  const now = new Date().toISOString();
  const full = items.map(m => ({ id: crypto.randomUUID(), date: now, ...m }));
  const all = [...full, ...readMovements()].slice(0, MAX_MOVEMENTS);
  writeJson(movPath, all);
  return full;
}

/* ---------------- variazioni ---------------- */

const round1 = (v: number) => Math.round(v * 10) / 10;

export interface SpoolChange { spoolId: string; deltaGrams: number; balanceAfter: number; reason: string }

/**
 * Variazione di una bobina (delta negativo = consumo). Il residuo non scende sotto zero:
 * il delta registrato è quello effettivamente applicato.
 */
export function adjustSpool(
  spoolId: string,
  delta: number,
  meta: { type: MovementType; quoteId?: string; note?: string } & Actor,
  inv?: InventoryFile,
): SpoolChange | null {
  const own = !inv;
  const data = inv || readInventoryFile();
  const s = data.spools.find(x => x.id === spoolId);
  if (!s || !delta) return null;
  const before = Number(s.weightRemaining) || 0;
  const after = round1(Math.max(0, before + delta));
  const applied = round1(after - before);
  if (!applied) return null;
  s.weightRemaining = after;
  s.updatedAt = new Date().toISOString();
  s.version = (s.version || 1) + 1;
  if (own) writeInventoryFile(data);
  logMovements([{ spoolId, deltaGrams: applied, balanceAfter: after, type: meta.type, quoteId: meta.quoteId, user: meta.user, apiKey: meta.apiKey, note: meta.note }]);
  if (before >= LOW_STOCK_GRAMS && after < LOW_STOCK_GRAMS) {
    emitWebhook('spool.low_stock', { spoolId, brand: s.brand, material: s.material, color: s.color, weightRemaining: after, threshold: LOW_STOCK_GRAMS });
  }
  return { spoolId, deltaGrams: applied, balanceAfter: after, reason: meta.note || meta.type };
}

export interface HardwareChange { hardwareId: string; deltaQty: number; balanceAfter: number; reason: string }

export function adjustHardware(
  hardwareId: string,
  delta: number,
  meta: { type: MovementType; quoteId?: string; note?: string } & Actor,
  inv?: InventoryFile,
): HardwareChange | null {
  const own = !inv;
  const data = inv || readInventoryFile();
  const h = data.hardware.find(x => x.id === hardwareId);
  if (!h || !delta) return null;
  const before = Number(h.qty) || 0;
  const after = Math.max(0, before + delta);
  const applied = after - before;
  if (!applied) return null;
  h.qty = after;
  h.updatedAt = new Date().toISOString();
  h.version = (h.version || 1) + 1;
  if (own) writeInventoryFile(data);
  logMovements([{ hardwareId, deltaQty: applied, balanceAfter: after, type: meta.type, quoteId: meta.quoteId, user: meta.user, apiKey: meta.apiKey, note: meta.note }]);
  return { hardwareId, deltaQty: applied, balanceAfter: after, reason: meta.note || meta.type };
}

/** Trova il componente di una voce di distinta: prima per hardwareId, poi per codice, poi per nome. */
export function matchHardware(item: { hardwareId?: string; name?: string; code?: string }, hardware: Hardware[]): Hardware | undefined {
  if (item.hardwareId) {
    const byId = hardware.find(h => h.id === item.hardwareId);
    if (byId) return byId;
  }
  const name = String(item.name || '').trim().toLowerCase();
  const code = String(item.code || '').trim().toLowerCase() || name.split('|').map(x => x.trim()).pop() || '';
  return hardware.find(h => h.code && String(h.code).trim().toLowerCase() === code)
    || hardware.find(h => h.name.trim().toLowerCase() === name);
}

/**
 * Pagina Magazzino: salva l'intero inventario. Le differenze rispetto al server diventano movimenti
 * (nuove bobine, correzioni manuali) e le bobine sparite vengono archiviate, non cancellate.
 */
export function saveInventoryFromUi(incoming: InventoryFile, actor: Actor) {
  const current = readInventoryFile();
  const now = new Date().toISOString();
  const movements: Array<Omit<Movement, 'id' | 'date'>> = [];
  const curSpools = new Map(current.spools.map(s => [s.id, s]));
  const curHw = new Map(current.hardware.map(h => [h.id, h]));
  const types = readSpoolTypes();

  const spools: Spool[] = (incoming.spools || []).map(s => {
    const prev = curSpools.get(s.id);
    const next: Spool = { ...prev, ...s, archived: false };
    // Allinea il tipo di bobina se la pagina ha cambiato la tara o il nome del tipo
    if (s.spoolType && (!prev || prev.spoolType !== s.spoolType)) {
      const label = String(s.spoolType).toLowerCase();
      next.spoolTypeId = types.find(t => label.startsWith(t.name.toLowerCase()))?.id ?? null;
    }
    if (!prev) {
      next.createdAt = now; next.updatedAt = now; next.version = 1;
      movements.push({ spoolId: s.id, deltaGrams: Number(s.weightRemaining) || 0, balanceAfter: Number(s.weightRemaining) || 0, type: 'nuova_bobina', ...actor, note: `${s.brand} ${s.material} ${s.color}` });
    } else {
      const d = round1((Number(s.weightRemaining) || 0) - (Number(prev.weightRemaining) || 0));
      if (d) movements.push({ spoolId: s.id, deltaGrams: d, balanceAfter: Number(s.weightRemaining) || 0, type: 'correzione_manuale', ...actor, note: 'Modifica dalla pagina Magazzino' });
      if (JSON.stringify({ ...prev, updatedAt: 0, version: 0 }) !== JSON.stringify({ ...next, updatedAt: 0, version: 0 })) {
        next.updatedAt = now; next.version = (prev.version || 1) + 1;
      }
    }
    return next;
  });
  const keptIds = new Set(spools.map(s => s.id));
  for (const old of current.spools) {
    if (!keptIds.has(old.id) && !old.archived) {
      spools.push({ ...old, archived: true, updatedAt: now, version: (old.version || 1) + 1 });
      movements.push({ spoolId: old.id, deltaGrams: 0, balanceAfter: Number(old.weightRemaining) || 0, type: 'archiviazione', ...actor, note: 'Rimossa dalla pagina Magazzino' });
    } else if (!keptIds.has(old.id)) spools.push(old);
  }

  const hardware: Hardware[] = (incoming.hardware || []).map(h => {
    const prev = curHw.get(h.id);
    const next: Hardware = { ...prev, ...h, archived: false };
    if (!prev) {
      next.createdAt = now; next.updatedAt = now; next.version = 1;
      movements.push({ hardwareId: h.id, deltaQty: Number(h.qty) || 0, balanceAfter: Number(h.qty) || 0, type: 'nuovo_componente', ...actor, note: `Nuovo componente ${h.name}` });
    } else {
      const d = (Number(h.qty) || 0) - (Number(prev.qty) || 0);
      if (d) movements.push({ hardwareId: h.id, deltaQty: d, balanceAfter: Number(h.qty) || 0, type: 'correzione_manuale', ...actor, note: 'Modifica dalla pagina Magazzino' });
      next.updatedAt = now; next.version = (prev.version || 1) + (d ? 1 : 0);
    }
    return next;
  });
  const keptHw = new Set(hardware.map(h => h.id));
  for (const old of current.hardware) if (!keptHw.has(old.id)) hardware.push({ ...old, archived: true, updatedAt: now });

  writeInventoryFile({ spools, hardware });
  logMovements(movements);
  return { spools, hardware };
}

/** Vista per la pagina Magazzino: senza le voci archiviate. */
export function activeInventory(inv = readInventoryFile()): InventoryFile {
  return { spools: inv.spools.filter(s => !s.archived), hardware: inv.hardware.filter(h => !h.archived) };
}
