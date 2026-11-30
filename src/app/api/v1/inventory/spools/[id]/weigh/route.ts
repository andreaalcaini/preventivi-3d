import { NextRequest, NextResponse } from 'next/server';
import { requestActor } from '@/lib/requestActor';
import { weighSpool } from '@/lib/spoolApi';
import { err, unauthorized, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/**
 * POST /api/v1/inventory/spools/{id}/weigh { grossWeight, note? }: peso lordo dalla bilancia;
 * il gestionale toglie la tara del tipo di bobina e salva il netto. Senza tara registrata: 409.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/inventory/spools/[id]/weigh'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante: { "grossWeight": 639 }');
  const r = weighSpool(id, body.grossWeight, { user: actor.user, apiKey: actor.apiKey }, body.note ? String(body.note) : undefined);
  if (r.status !== 200) return err(r.status, r.error!);
  logActivity(actor.label, 'magazzino', id, `Pesata: lordo ${r.result!.grossWeight} g → netto ${r.result!.netWeight} g`);
  return NextResponse.json({ success: true, ...r.result });
}
