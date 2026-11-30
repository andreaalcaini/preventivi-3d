import { NextRequest, NextResponse } from 'next/server';
import { readPrinters, writePrinters, newPrinter } from '@/lib/maintenanceStore';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, idempotent, readJsonBody, etagOf } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/** GET /api/v1/maintenance/printers: stampanti con contatori e interventi. */
export async function GET(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  return NextResponse.json({ items: readPrinters() });
}

/**
 * POST /api/v1/maintenance/printers { name, model, nozzleType, totalPrintHours, nozzleLifespanHours,
 * lubricationIntervalHours, beltsCheckIntervalHours, status, notes }. Supporta Idempotency-Key.
 */
export async function POST(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { text, json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');
  return idempotent(request, actor, text, async () => {
    if (!String(b.name || '').trim()) return err(400, 'name è obbligatorio');
    if (b.totalPrintHours !== undefined && !(Number(b.totalPrintHours) >= 0)) return err(400, 'totalPrintHours deve essere maggiore o uguale a zero');
    const p = newPrinter(b);
    writePrinters([...readPrinters(), p]);
    logActivity(actor.label, 'manutenzione', p.id, `Nuova stampante via API: ${p.name}`);
    return NextResponse.json({ success: true, printer: p }, { status: 201, headers: { ETag: etagOf(p.id, 1) } });
  });
}
