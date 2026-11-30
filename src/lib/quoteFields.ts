import type { QuoteRecord } from '@/lib/labData';
import { JOB_STATUSES, type JobStatus } from '@/lib/labData';
import { readInventoryFile, matchHardware } from '@/lib/inventoryStore';
import { readCalcSettings } from '@/lib/calcSettingsStore';
import { calcQuoteTotals, settingsFor, totalsSummary } from '@/lib/quoteCalc';
import { getClient, findClientByName } from '@/lib/clientsStore';

/** Campi di un lavoro modificabili via API, con validazione. */

const PRICING_TYPES = ['amico', 'collega', 'commerciale', 'richiesta_cliente'];
const ROUNDING = ['none', 'excess', 'defect', 'nearest'];

type Body = Record<string, unknown>;

function nonNeg(v: unknown, field: string, errors: string[], opts: { int?: boolean; max?: number } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > (opts.max ?? 1e7)) { errors.push(`${field} deve essere un numero tra 0 e ${opts.max ?? 1e7}`); return undefined; }
  return opts.int ? Math.round(n) : Math.round(n * 1000) / 1000;
}

/**
 * Applica al lavoro i campi presenti nel corpo. Restituisce i campi cambiati o gli errori di validazione.
 * Non tocca il magazzino: lo fa il chiamante (riallineamento o primo scarico).
 */
export function applyQuoteFields(q: QuoteRecord, body: Body): { changed: string[]; errors: string[] } {
  const errors: string[] = [];
  const before = JSON.stringify(q);
  const prev: Record<string, unknown> = JSON.parse(before);
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  for (const k of ['name', 'clientName', 'clientContact', 'material', 'description', 'preferredColor', 'makerWorldUrl'] as const) {
    if (has(k)) {
      const v = String(body[k] ?? '').trim();
      if (k === 'name' && !v) errors.push('name non può essere vuoto');
      else q[k] = v.slice(0, k === 'description' ? 4000 : 200);
    }
  }
  if (has('clientId')) {
    const c = body.clientId ? getClient(String(body.clientId)) : null;
    if (body.clientId && !c) errors.push('clientId non trovato');
    else if (c) { q.clientId = c.id; q.clientName = c.name; }
    else { delete q.clientId; }
  } else if (has('clientName')) {
    const c = findClientByName(String(q.clientName || ''));
    if (c) q.clientId = c.id; else delete q.clientId;
  }
  for (const [k, opts] of [
    ['weight', {}], ['purgeWeight', {}], ['hours', { int: true, max: 10000 }], ['mins', { int: true, max: 59 }],
    ['prepMins', { int: true, max: 100000 }], ['postMins', { int: true, max: 100000 }], ['cadCost', {}], ['urgencyCost', {}],
    ['discount', { max: 100 }], ['spoolCost', { max: 10000 }], ['roundingStep', { max: 1000 }], ['colorChanges', { int: true, max: 1000 }],
  ] as const) {
    if (has(k)) { const v = nonNeg(body[k], k, errors, opts); if (v !== undefined) q[k] = v; }
  }
  if (has('quantity')) {
    const v = nonNeg(body.quantity, 'quantity', errors, { int: true, max: 100000 });
    if (v !== undefined) { if (v < 1) errors.push('quantity deve essere almeno 1'); else q.quantity = v; }
  }
  if (has('multiColor')) q.multiColor = Boolean(body.multiColor);
  if (has('pricingType')) {
    if (!PRICING_TYPES.includes(String(body.pricingType))) errors.push(`pricingType ammessi: ${PRICING_TYPES.join(', ')}`);
    else q.pricingType = body.pricingType;
  }
  if (has('roundingMode')) {
    if (!ROUNDING.includes(String(body.roundingMode))) errors.push(`roundingMode ammessi: ${ROUNDING.join(', ')}`);
    else q.roundingMode = body.roundingMode;
  }
  if (has('status')) {
    if (!JOB_STATUSES.includes(body.status as JobStatus)) errors.push(`status ammessi: ${JOB_STATUSES.join(', ')}`);
    else q.status = body.status as JobStatus;
  }

  const inv = readInventoryFile();
  if (has('spoolId')) {
    if (!body.spoolId) q.spoolId = '';
    else {
      const s = inv.spools.find(x => x.id === String(body.spoolId) && !x.archived);
      if (!s) errors.push('spoolId non trovato');
      else {
        q.spoolId = s.id;
        // Costo al kg dalla bobina, come quando la si sceglie nel calcolatore
        if (!has('spoolCost') && s.cost) q.spoolCost = Math.round((Number(s.cost) / Math.max(0.001, (Number(s.weightTotal) || 1000) / 1000)) * 100) / 100;
        if (!has('material') && s.material) q.material = s.material;
      }
    }
  }
  if (has('extraBom')) {
    if (!Array.isArray(body.extraBom)) errors.push('extraBom deve essere un elenco');
    else {
      const items: Array<Record<string, unknown>> = [];
      (body.extraBom as Array<Record<string, unknown>>).slice(0, 100).forEach((it, i) => {
        const hw = it.hardwareId ? inv.hardware.find(h => h.id === String(it.hardwareId)) : matchHardware({ name: String(it.name || ''), code: it.code ? String(it.code) : undefined }, inv.hardware);
        if (it.hardwareId && !hw) { errors.push(`extraBom[${i}].hardwareId non trovato`); return; }
        const qty = Number(it.qty ?? 1);
        if (!(qty > 0)) { errors.push(`extraBom[${i}].qty deve essere maggiore di zero`); return; }
        items.push({
          name: String(it.name || hw?.name || 'Componente').slice(0, 120),
          qty,
          cost: Number.isFinite(Number(it.cost)) ? Number(it.cost) : Number(hw?.cost) || 0,
          ...(hw ? { hardwareId: hw.id } : {}),
          ...(it.code || hw?.code ? { code: String(it.code || hw?.code) } : {}),
        });
      });
      q.extraBom = items as QuoteRecord['extraBom'];
    }
  }

  const changed = Object.keys({ ...prev, ...q }).filter(k => JSON.stringify(prev[k] ?? null) !== JSON.stringify(q[k] ?? null));
  return { changed, errors };
}

/** Ricalcola prezzo e utile con le impostazioni del calcolatore e il profilo del lavoro. */
export function recalcQuote(q: QuoteRecord) {
  const base = readCalcSettings().settings;
  const t = calcQuoteTotals(q as never, settingsFor(base, String(q.pricingType || '')));
  q.totalCalculated = Math.round(t.finalPrice * 100) / 100;
  q.estimatedProfit = Math.round(t.estimatedProfit * 100) / 100;
  return totalsSummary(t);
}

/** Vista completa per l'API: campi del lavoro con totali numerici e tempo in minuti. */
export function quoteView(q: QuoteRecord) {
  return {
    ...q,
    printTimeMinutes: (Number(q.hours) || 0) * 60 + (Number(q.mins) || 0),
    total: Math.round((Number(q.totalCalculated) || 0) * 100) / 100,
    version: Number(q.version) || 1,
  };
}
