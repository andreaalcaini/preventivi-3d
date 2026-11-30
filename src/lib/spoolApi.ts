import crypto from 'crypto';
import {
  readInventoryFile, writeInventoryFile, readSpoolTypes, tareOf, logMovements, adjustSpool,
  LOW_STOCK_GRAMS, type Spool, type Hardware, type Actor, type SpoolType,
} from '@/lib/inventoryStore';

/** Validazione e viste delle bobine e dei componenti per l'API v1. */

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

export function spoolView(s: Spool, types = readSpoolTypes()) {
  const type = s.spoolTypeId ? types.find(t => t.id === s.spoolTypeId) : null;
  const tare = tareOf(s, types);
  return {
    id: s.id, brand: s.brand, material: s.material, color: s.color, colorHex: s.colorHex || null,
    cost: Number(s.cost) || 0, weightTotal: Number(s.weightTotal) || 0, weightRemaining: Number(s.weightRemaining) || 0,
    spoolTypeId: s.spoolTypeId || null, spoolTypeName: type?.name || s.spoolType || null, tareGrams: tare,
    lowStock: (Number(s.weightRemaining) || 0) < LOW_STOCK_GRAMS, notes: s.notes || '', archived: Boolean(s.archived),
    createdAt: s.createdAt || null, updatedAt: s.updatedAt || null, version: s.version || 1,
  };
}

export function hardwareView(h: Hardware) {
  return {
    id: h.id, name: h.name, code: h.code || '', qty: Number(h.qty) || 0, cost: Number(h.cost) || 0,
    minQty: Number(h.minQty) || 0, lowStock: h.minQty ? (Number(h.qty) || 0) <= Number(h.minQty) : false,
    archived: Boolean(h.archived), createdAt: h.createdAt || null, updatedAt: h.updatedAt || null, version: h.version || 1,
  };
}

/**
 * Applica i campi di una bobina. Il peso residuo modificato qui genera un movimento di correzione manuale.
 */
export function applySpoolFields(s: Spool, body: Record<string, unknown>, isNew: boolean): string[] {
  const errors: string[] = [];
  const has = (k: string) => body[k] !== undefined;
  for (const [k, max] of [['brand', 60], ['material', 60], ['color', 60], ['notes', 1000]] as const) if (has(k)) s[k] = str(body[k], max);
  if (has('colorHex')) {
    const hex = str(body.colorHex, 9);
    if (hex && !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) errors.push('colorHex deve essere nel formato #RRGGBB');
    else s.colorHex = hex || undefined;
  }
  for (const k of ['cost', 'weightTotal'] as const) {
    if (has(k)) {
      const n = Number(body[k]);
      if (!Number.isFinite(n) || n < 0) errors.push(`${k} deve essere un numero maggiore o uguale a zero`);
      else s[k] = n;
    }
  }
  if (has('weightRemaining') && isNew) {
    const n = Number(body.weightRemaining);
    if (!Number.isFinite(n) || n < 0) errors.push('weightRemaining deve essere un numero maggiore o uguale a zero');
    else s.weightRemaining = n;
  }
  if (has('spoolTypeId')) {
    if (!body.spoolTypeId) { s.spoolTypeId = null; }
    else {
      const t = readSpoolTypes().find(x => x.id === String(body.spoolTypeId));
      if (!t) errors.push('spoolTypeId non trovato (vedi /api/v1/inventory/spool-types)');
      else { s.spoolTypeId = t.id; s.spoolTare = t.tareGrams; s.spoolType = t.name; }
    }
  }
  if (has('tareGrams')) {
    const n = Number(body.tareGrams);
    if (!Number.isFinite(n) || n < 0 || n > 2000) errors.push('tareGrams deve essere tra 0 e 2000');
    // Tara specifica della bobina: vale solo se non è collegato un tipo
    else { s.spoolTare = n; if (!has('spoolTypeId')) s.spoolTypeId = null; }
  }
  if (isNew) {
    if (!s.brand) errors.push('brand è obbligatorio');
    if (!s.material) errors.push('material è obbligatorio');
  }
  return errors;
}

export function createSpool(body: Record<string, unknown>, actor: Actor) {
  const now = new Date().toISOString();
  const s: Spool = { id: crypto.randomUUID(), brand: '', material: '', color: '', cost: 0, weightTotal: 1000, weightRemaining: 0, spoolTypeId: null, createdAt: now, updatedAt: now, version: 1 };
  if (body.weightRemaining === undefined) body = { ...body, weightRemaining: body.weightTotal ?? 1000 };
  const errors = applySpoolFields(s, body, true);
  if (errors.length) return { errors };
  const inv = readInventoryFile();
  inv.spools.push(s);
  writeInventoryFile(inv);
  logMovements([{ spoolId: s.id, deltaGrams: s.weightRemaining, balanceAfter: s.weightRemaining, type: 'nuova_bobina', ...actor, note: `${s.brand} ${s.material} ${s.color}`.trim() }]);
  return { spool: s };
}

/** Pesata: peso lordo dalla bilancia meno la tara del tipo di bobina. Senza tara: errore 409. */
export function weighSpool(id: string, grossWeight: unknown, actor: Actor, note?: string) {
  const gross = Number(grossWeight);
  if (!Number.isFinite(gross) || gross < 0 || gross > 20000) return { status: 400, error: 'grossWeight deve essere un numero in grammi' };
  const inv = readInventoryFile();
  const s = inv.spools.find(x => x.id === id && !x.archived);
  if (!s) return { status: 404, error: 'Bobina non trovata' };
  const tare = tareOf(s);
  if (tare === null) return { status: 409, error: 'Tara non registrata per questa bobina: imposta spoolTypeId o tareGrams prima di pesarla' };
  const net = Math.max(0, Math.round((gross - tare) * 10) / 10);
  const before = Number(s.weightRemaining) || 0;
  const change = adjustSpool(id, net - before, { type: 'pesata', note: note || `Pesata: lordo ${gross} g, tara ${tare} g, netto ${net} g`, ...actor });
  return { status: 200, result: { spoolId: id, grossWeight: gross, tareGrams: tare, netWeight: net, previous: before, deltaGrams: change?.deltaGrams ?? 0 } };
}

/** Tipi di bobina (tare). */
export const SPOOL_MATERIALS: SpoolType['material'][] = ['plastica', 'cartone', 'riutilizzabile', 'altro'];

export function sanitizeType(body: Record<string, unknown>, prev?: SpoolType): SpoolType | { error: string } {
  const name = body.name !== undefined ? String(body.name).trim().slice(0, 120) : prev?.name || '';
  if (!name) return { error: 'name è obbligatorio' };
  const tare = body.tareGrams !== undefined ? Number(body.tareGrams) : prev?.tareGrams;
  if (tare === undefined || !Number.isFinite(tare) || tare < 0 || tare > 2000) return { error: 'tareGrams deve essere tra 0 e 2000' };
  const material = (body.material !== undefined ? String(body.material) : prev?.material || 'plastica') as SpoolType['material'];
  if (!SPOOL_MATERIALS.includes(material)) return { error: `material ammessi: ${SPOOL_MATERIALS.join(', ')}` };
  return {
    id: prev?.id || crypto.randomUUID(),
    name,
    brand: body.brand !== undefined ? String(body.brand).trim().slice(0, 60) : prev?.brand || name.split(' - ')[0],
    tareGrams: Math.round(tare * 10) / 10,
    material,
    reusable: body.reusable !== undefined ? Boolean(body.reusable) : prev?.reusable ?? material === 'riutilizzabile',
    description: body.description !== undefined ? String(body.description).slice(0, 300) : prev?.description || '',
  };
}

