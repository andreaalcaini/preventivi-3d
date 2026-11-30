import { NextRequest, NextResponse } from 'next/server';
import { requestActor } from '@/lib/requestActor';
import { createSpool, spoolView, weighSpool } from '@/lib/spoolApi';
import { err, unauthorized, idempotent, readJsonBody, etagOf } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/**
 * POST /api/v1/inventory/spools: nuova bobina
 * { brand, material, color, colorHex, cost, weightTotal, weightRemaining, spoolTypeId, tareGrams, notes }. Supporta Idempotency-Key.
 */
export async function POST(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { text, json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');
  return idempotent(request, actor, text, async () => {
    const r = createSpool(body, { user: actor.user, apiKey: actor.apiKey });
    if ('errors' in r && r.errors) return err(400, r.errors.join('; '), { errors: r.errors });
    const s = r.spool!;
    logActivity(actor.label, 'magazzino', s.id, `Nuova bobina via API: ${s.brand} ${s.material} ${s.color} (${s.weightRemaining} g)`);
    return NextResponse.json({ success: true, spool: spoolView(s) }, { status: 201, headers: { ETag: etagOf(s.id, 1) } });
  });
}

/**
 * PATCH /api/v1/inventory/spools: pesata di più bobine in una chiamata.
 * Corpo: [{ "id": "...", "grossWeight": 639 }, ...]. Ogni voce ha il proprio esito (le altre proseguono anche se una fallisce).
 */
export async function PATCH(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const body = await request.json().catch(() => null);
  const list = Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : null;
  if (!list) return err(400, 'Invia un elenco: [{ "id": "...", "grossWeight": 639 }]');
  if (list.length > 200) return err(400, 'Massimo 200 bobine per chiamata');
  const results = list.map((it: { id?: unknown; grossWeight?: unknown }) => {
    const r = weighSpool(String(it?.id || ''), it?.grossWeight, { user: actor.user, apiKey: actor.apiKey });
    return r.status === 200 ? { id: it.id, ok: true, ...r.result } : { id: it?.id, ok: false, status: r.status, error: r.error };
  });
  const ok = results.filter((r: { ok: boolean }) => r.ok).length;
  if (ok) logActivity(actor.label, 'magazzino', '', `Pesata di ${ok} bobine via API`);
  return NextResponse.json({ updated: ok, failed: results.length - ok, results }, { status: ok || !results.length ? 200 : 409 });
}
