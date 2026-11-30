import { NextRequest, NextResponse } from 'next/server';
import { readSpoolTypes, writeSpoolTypes } from '@/lib/inventoryStore';
import { sanitizeType } from '@/lib/spoolApi';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/** GET /api/v1/inventory/spool-types: catalogo delle tare (id, nome, tara, materiale, riutilizzabile). */
export async function GET(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  return NextResponse.json({ items: readSpoolTypes() });
}

/** POST { name, tareGrams, material, reusable, brand?, description? } */
export async function POST(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');
  const t = sanitizeType(body);
  if ('error' in t) return err(400, t.error);
  const types = readSpoolTypes();
  if (types.some(x => x.name.toLowerCase() === t.name.toLowerCase())) return err(409, `Esiste già un tipo "${t.name}"`);
  writeSpoolTypes([...types, t]);
  logActivity(actor.label, 'magazzino', t.id, `Nuovo tipo di bobina: ${t.name} (${t.tareGrams} g)`);
  return NextResponse.json({ success: true, type: t }, { status: 201 });
}
