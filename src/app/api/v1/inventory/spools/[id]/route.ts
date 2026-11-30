import { NextRequest } from 'next/server';
import { readInventoryFile, writeInventoryFile, adjustSpool, logMovements } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { applySpoolFields, spoolView } from '@/lib/spoolApi';
import { err, unauthorized, withEtag, checkIfMatch, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/spools/[id]'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const s = readInventoryFile().spools.find(x => x.id === id);
  if (!s) return err(404, 'Bobina non trovata');
  return withEtag(spoolView(s), s.id, s.version);
}

/**
 * PATCH /api/v1/inventory/spools/{id}: modifica tutti i campi (marca, materiale, colore, costo, peso totale,
 * tipo di bobina e tara, note). Il residuo si cambia con weightRemaining (correzione) o gramsUsed (consumo):
 * entrambi lasciano un movimento. If-Match facoltativo.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/spools/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');

  const inv = readInventoryFile();
  const s = inv.spools.find(x => x.id === id);
  if (!s || s.archived) return err(404, 'Bobina non trovata');
  const conflict = checkIfMatch(request, s.id, s.version);
  if (conflict) return conflict;

  const before = JSON.stringify(s);
  const errors = applySpoolFields(s, body, false);
  if (body.weightRemaining !== undefined && (!Number.isFinite(Number(body.weightRemaining)) || Number(body.weightRemaining) < 0)) errors.push('weightRemaining deve essere un numero maggiore o uguale a zero');
  if (body.gramsUsed !== undefined && !(Number(body.gramsUsed) > 0)) errors.push('gramsUsed deve essere maggiore di zero');
  if (errors.length) return err(400, errors.join('; '), { errors });
  const fieldsChanged = JSON.stringify(s) !== before;
  if (fieldsChanged) { s.updatedAt = new Date().toISOString(); s.version = (s.version || 1) + 1; }
  writeInventoryFile(inv);

  const who = { user: actor.user, apiKey: actor.apiKey };
  const movements = [];
  if (body.weightRemaining !== undefined) {
    const c = adjustSpool(id, Number(body.weightRemaining) - (Number(s.weightRemaining) || 0), { type: 'correzione_manuale', note: String(body.note || 'Correzione via API'), ...who });
    if (c) movements.push(c);
  } else if (body.gramsUsed !== undefined) {
    const c = adjustSpool(id, -Number(body.gramsUsed), { type: 'scarico_lavoro', quoteId: body.quoteId ? String(body.quoteId) : undefined, note: String(body.note || 'Consumo via API'), ...who });
    if (c) movements.push(c);
  }
  const fresh = readInventoryFile().spools.find(x => x.id === id)!;
  if (fieldsChanged || movements.length) logActivity(actor.label, 'magazzino', id, `Bobina ${fresh.brand} ${fresh.material} ${fresh.color} modificata via API`);
  return withEtag({ success: true, spool: spoolView(fresh), inventory: movements }, fresh.id, fresh.version);
}

/** DELETE: archivia la bobina (resta citata dai lavori vecchi e nei movimenti). */
export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/spools/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const inv = readInventoryFile();
  const s = inv.spools.find(x => x.id === id);
  if (!s || s.archived) return err(404, 'Bobina non trovata');
  const conflict = checkIfMatch(request, s.id, s.version);
  if (conflict) return conflict;
  s.archived = true;
  s.updatedAt = new Date().toISOString();
  s.version = (s.version || 1) + 1;
  writeInventoryFile(inv);
  logMovements([{ spoolId: id, deltaGrams: 0, balanceAfter: Number(s.weightRemaining) || 0, type: 'archiviazione', user: actor.user, apiKey: actor.apiKey, note: 'Archiviata via API' }]);
  logActivity(actor.label, 'magazzino', id, `Bobina archiviata: ${s.brand} ${s.material} ${s.color}`);
  return Response.json({ success: true, archived: true });
}
