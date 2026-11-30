import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { readInventoryFile, writeInventoryFile, logMovements, type Hardware } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { hardwareView } from '@/lib/spoolApi';
import { err, unauthorized, idempotent, readJsonBody, etagOf } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/** GET /api/v1/inventory/hardware: componenti di magazzino. */
export async function GET(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  const archived = request.nextUrl.searchParams.get('archived') === 'true';
  return NextResponse.json({ items: readInventoryFile().hardware.filter(h => archived || !h.archived).map(hardwareView) });
}

/** POST { name, code?, qty, cost, minQty? }: nuovo componente. Supporta Idempotency-Key. */
export async function POST(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { text, json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');
  return idempotent(request, actor, text, async () => {
    const name = String(b.name || '').trim().slice(0, 120);
    if (!name) return err(400, 'name è obbligatorio');
    const qty = Number(b.qty ?? 0), cost = Number(b.cost ?? 0), minQty = Number(b.minQty ?? 0);
    if (![qty, cost, minQty].every(n => Number.isFinite(n) && n >= 0)) return err(400, 'qty, cost e minQty devono essere numeri maggiori o uguali a zero');
    const inv = readInventoryFile();
    const code = String(b.code || '').trim().slice(0, 60);
    if (code && inv.hardware.some(h => !h.archived && String(h.code || '').toLowerCase() === code.toLowerCase())) return err(409, `Esiste già un componente con codice ${code}`);
    const now = new Date().toISOString();
    const h: Hardware = { id: crypto.randomUUID(), name, code, qty, cost, minQty, createdAt: now, updatedAt: now, version: 1 };
    inv.hardware.push(h);
    writeInventoryFile(inv);
    logMovements([{ hardwareId: h.id, deltaQty: qty, balanceAfter: qty, type: 'nuovo_componente', user: actor.user, apiKey: actor.apiKey, note: name }]);
    logActivity(actor.label, 'magazzino', h.id, `Nuovo componente via API: ${name}${code ? ` (${code})` : ''}, ${qty} pz`);
    return NextResponse.json({ success: true, hardware: hardwareView(h) }, { status: 201, headers: { ETag: etagOf(h.id, 1) } });
  });
}
