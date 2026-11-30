import { NextRequest } from 'next/server';
import { readInventoryFile, writeInventoryFile, adjustHardware, logMovements } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { hardwareView } from '@/lib/spoolApi';
import { err, unauthorized, withEtag, checkIfMatch, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/hardware/[id]'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const h = readInventoryFile().hardware.find(x => x.id === id);
  if (!h) return err(404, 'Componente non trovato');
  return withEtag(hardwareView(h), h.id, h.version);
}

/**
 * PATCH /api/v1/inventory/hardware/{id}: modifica nome, codice, costo, scorta minima e quantità,
 * oppure { "deltaQty": -30, "quoteId"?: "...", "note"?: "..." } per scaricare o caricare. Le quantità lasciano un movimento.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/hardware/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');
  const inv = readInventoryFile();
  const h = inv.hardware.find(x => x.id === id);
  if (!h || h.archived) return err(404, 'Componente non trovato');
  const conflict = checkIfMatch(request, h.id, h.version);
  if (conflict) return conflict;

  const errors: string[] = [];
  if (b.name !== undefined) { const n = String(b.name).trim(); if (!n) errors.push('name non può essere vuoto'); else h.name = n.slice(0, 120); }
  if (b.code !== undefined) h.code = String(b.code).trim().slice(0, 60);
  for (const k of ['cost', 'minQty'] as const) {
    if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isFinite(n) || n < 0) errors.push(`${k} deve essere maggiore o uguale a zero`); else h[k] = n; }
  }
  if (b.qty !== undefined && (!Number.isFinite(Number(b.qty)) || Number(b.qty) < 0)) errors.push('qty deve essere maggiore o uguale a zero');
  if (b.deltaQty !== undefined && !Number.isFinite(Number(b.deltaQty))) errors.push('deltaQty deve essere un numero');
  if (errors.length) return err(400, errors.join('; '), { errors });
  h.updatedAt = new Date().toISOString();
  h.version = (h.version || 1) + 1;
  writeInventoryFile(inv);

  const who = { user: actor.user, apiKey: actor.apiKey };
  const movements = [];
  if (b.deltaQty !== undefined) {
    const d = Number(b.deltaQty);
    const c = adjustHardware(id, d, { type: d < 0 ? 'scarico_lavoro' : 'correzione_manuale', quoteId: b.quoteId ? String(b.quoteId) : undefined, note: String(b.note || (d < 0 ? 'Scarico via API' : 'Carico via API')), ...who });
    if (c) movements.push(c);
  } else if (b.qty !== undefined) {
    const c = adjustHardware(id, Number(b.qty) - (Number(h.qty) || 0), { type: 'correzione_manuale', note: String(b.note || 'Correzione via API'), ...who });
    if (c) movements.push(c);
  }
  const fresh = readInventoryFile().hardware.find(x => x.id === id)!;
  logActivity(actor.label, 'magazzino', id, `Componente ${fresh.name} modificato via API${movements.length ? ` (${fresh.qty} pz)` : ''}`);
  return withEtag({ success: true, hardware: hardwareView(fresh), inventory: movements }, fresh.id, fresh.version);
}

/** DELETE: archivia il componente. */
export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/hardware/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const inv = readInventoryFile();
  const h = inv.hardware.find(x => x.id === id);
  if (!h || h.archived) return err(404, 'Componente non trovato');
  h.archived = true;
  h.updatedAt = new Date().toISOString();
  writeInventoryFile(inv);
  logMovements([{ hardwareId: id, deltaQty: 0, balanceAfter: Number(h.qty) || 0, type: 'archiviazione', user: actor.user, apiKey: actor.apiKey, note: 'Archiviato via API' }]);
  logActivity(actor.label, 'magazzino', id, `Componente archiviato: ${h.name}`);
  return Response.json({ success: true, archived: true });
}
