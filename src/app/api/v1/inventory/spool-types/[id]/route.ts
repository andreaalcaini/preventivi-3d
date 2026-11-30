import { NextRequest, NextResponse } from 'next/server';
import { readSpoolTypes, writeSpoolTypes, readInventoryFile, writeInventoryFile } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { sanitizeType } from '@/lib/spoolApi';

/** PATCH: modifica il tipo; se cambia la tara la aggiorna anche sulle bobine collegate. */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/spool-types/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');
  const types = readSpoolTypes();
  const prev = types.find(t => t.id === id);
  if (!prev) return err(404, 'Tipo di bobina non trovato');
  const t = sanitizeType(body, prev);
  if ('error' in t) return err(400, t.error);
  writeSpoolTypes(types.map(x => (x.id === id ? t : x)));
  const inv = readInventoryFile();
  let linked = 0;
  for (const s of inv.spools) if (s.spoolTypeId === id) { s.spoolTare = t.tareGrams; s.spoolType = t.name; linked++; }
  if (linked) writeInventoryFile(inv);
  logActivity(actor.label, 'magazzino', id, `Tipo di bobina modificato: ${t.name} (${t.tareGrams} g)${linked ? `, ${linked} bobine aggiornate` : ''}`);
  return NextResponse.json({ success: true, type: t, linkedSpools: linked });
}

/** DELETE: rimuove il tipo se nessuna bobina lo usa (altrimenti 409). */
export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/spool-types/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const types = readSpoolTypes();
  const t = types.find(x => x.id === id);
  if (!t) return err(404, 'Tipo di bobina non trovato');
  const used = readInventoryFile().spools.filter(s => s.spoolTypeId === id && !s.archived).length;
  if (used) return err(409, `Il tipo è usato da ${used} bobine: cambia prima il loro tipo`);
  writeSpoolTypes(types.filter(x => x.id !== id));
  logActivity(actor.label, 'magazzino', id, `Tipo di bobina rimosso: ${t.name}`);
  return NextResponse.json({ success: true });
}
