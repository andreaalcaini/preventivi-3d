import { NextRequest } from 'next/server';
import { readPrinters, writePrinters, touchPrinter, STATUSES, type Printer } from '@/lib/maintenanceStore';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, withEtag, checkIfMatch, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/maintenance/printers/[id]'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const p = readPrinters().find(x => x.id === id);
  if (!p) return err(404, 'Stampante non trovata');
  return withEtag(p, p.id, p.version || 1);
}

const NUM_FIELDS = ['totalPrintHours', 'nozzleLifespanHours', 'lubricationIntervalHours', 'beltsCheckIntervalHours', 'nozzleInstalledAtHours', 'lastLubricationHours', 'lastBeltsCheckHours'] as const;

/**
 * PATCH /api/v1/maintenance/printers/{id}: nome, modello, ugello, intervalli, stato, note, contatori;
 * { "addHours": 3.5 } aggiunge ore di stampa al contatore. If-Match facoltativo.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/v1/maintenance/printers/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');
  const list = readPrinters();
  const p = list.find(x => x.id === id);
  if (!p) return err(404, 'Stampante non trovata');
  const conflict = checkIfMatch(request, p.id, p.version || 1);
  if (conflict) return conflict;

  const errors: string[] = [];
  for (const k of ['name', 'model', 'nozzleType'] as const) {
    if (b[k] !== undefined) { const v = String(b[k]).trim(); if (!v) errors.push(`${k} non può essere vuoto`); else p[k] = v.slice(0, 80); }
  }
  if (b.notes !== undefined) p.notes = String(b.notes).slice(0, 2000);
  if (b.status !== undefined) {
    if (!STATUSES.includes(b.status as Printer['status'])) errors.push(`status ammessi: ${STATUSES.join(', ')}`); else p.status = b.status as Printer['status'];
  }
  for (const k of NUM_FIELDS) {
    if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isFinite(n) || n < 0) errors.push(`${k} deve essere maggiore o uguale a zero`); else p[k] = n; }
  }
  if (b.addHours !== undefined) {
    const h = Number(b.addHours);
    if (!(h > 0) || h > 1000) errors.push('addHours deve essere tra 0 e 1000');
    else p.totalPrintHours = Math.round((Number(p.totalPrintHours) + h) * 100) / 100;
  }
  if (errors.length) return err(400, errors.join('; '), { errors });
  touchPrinter(p);
  writePrinters(list);
  logActivity(actor.label, 'manutenzione', id, `Stampante ${p.name} modificata via API${b.addHours ? ` (+${Number(b.addHours)} h)` : ''}`);
  return withEtag({ success: true, printer: p }, p.id, p.version || 1);
}

export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/maintenance/printers/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const list = readPrinters();
  const p = list.find(x => x.id === id);
  if (!p) return err(404, 'Stampante non trovata');
  writePrinters(list.filter(x => x.id !== id));
  logActivity(actor.label, 'manutenzione', id, `Stampante rimossa via API: ${p.name}`);
  return Response.json({ success: true });
}
