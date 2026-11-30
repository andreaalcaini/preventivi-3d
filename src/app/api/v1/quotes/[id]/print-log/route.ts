import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { readPrinters, addPrinterHours } from '@/lib/maintenanceStore';
import { adjustSpool } from '@/lib/inventoryStore';
import { deductForQuote, touchQuote, type Deduction, type StockChange } from '@/lib/quoteOps';
import { quoteView } from '@/lib/quoteFields';
import { err, unauthorized, idempotent, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';
import type { ProductionInfo } from '@/lib/production';

interface PrintLog {
  id: string; printerId: string; plate: number | null; start: string; end: string; minutes: number;
  outcome: 'ok' | 'fallita' | 'annullata'; grams: number; spoolId: string | null; note: string; recordedAt: string; by: string;
}

/** GET /api/v1/quotes/{id}/print-log: stampe reali registrate sul lavoro. */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/print-log'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const q = readQuotes().find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  return NextResponse.json({ items: (q.printLogs as PrintLog[] | undefined) || [] });
}

/**
 * POST /api/v1/quotes/{id}/print-log { printerId, plate?, start, end, outcome: ok|fallita|annullata, grams, spoolId?, note? }
 * Aggiorna in un colpo: ore della stampante; magazzino (le stampe fallite o annullate scaricano i grammi come scarto;
 * per le stampe riuscite il primo log scarica il consumo previsto e, se i grammi reali lo superano, l'eccedenza);
 * consuntivo del lavoro; stato (richiesta/in attesa → in stampa). Supporta Idempotency-Key.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/print-log'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { text, json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');

  return idempotent(request, actor, text, async () => {
    const outcome = String(b.outcome || '');
    if (!['ok', 'fallita', 'annullata'].includes(outcome)) return err(400, 'outcome ammessi: ok, fallita, annullata');
    const start = Date.parse(String(b.start || ''));
    const end = Date.parse(String(b.end || ''));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return err(400, 'start e end devono essere date ISO valide, con end successivo a start');
    const grams = Number(b.grams ?? 0);
    if (!Number.isFinite(grams) || grams < 0) return err(400, 'grams deve essere un numero maggiore o uguale a zero');
    const printer = readPrinters().find(p => p.id === String(b.printerId || ''));
    if (!printer) return err(400, 'printerId non trovato');

    const quotes = readQuotes();
    const q = quotes.find(x => String(x.id) === id);
    if (!q) return err(404, 'Preventivo non trovato');

    const minutes = Math.round((end - start) / 60000);
    const spoolId = b.spoolId ? String(b.spoolId) : (q.spoolId ? String(q.spoolId) : null);
    const stockActor = { user: actor.user, apiKey: actor.apiKey };
    const inventory: StockChange[] = [];
    const log: PrintLog = {
      id: crypto.randomUUID(), printerId: printer.id, plate: b.plate !== undefined ? Number(b.plate) || null : null,
      start: new Date(start).toISOString(), end: new Date(end).toISOString(), minutes, outcome: outcome as PrintLog['outcome'],
      grams: Math.round(grams * 10) / 10, spoolId, note: String(b.note || '').slice(0, 300), recordedAt: new Date().toISOString(), by: actor.label,
    };

    const prod: ProductionInfo = { ...((q.production as ProductionInfo) || {}) };
    if (!prod.printerId) prod.printerId = printer.id;
    let statusFrom: string | null = null;

    if (outcome === 'ok') {
      if (q.status === 'richiesta' || q.status === 'in_attesa' || !q.status) {
        statusFrom = q.status || 'in_attesa';
        q.status = 'in_stampa';
      }
      inventory.push(...deductForQuote(q, stockActor));
      const prevActual = (q.actual as { grams?: number; hours?: number } | null) || {};
      q.actual = {
        grams: Math.round(((prevActual.grams || 0) + log.grams) * 10) / 10,
        hours: Math.round(((prevActual.hours || 0) + minutes / 60) * 100) / 100,
        recordedAt: new Date().toISOString(),
      };
      // Se il consumo reale supera quanto già scaricato, si scarica l'eccedenza
      const ded = q.deduction as Deduction | undefined;
      const realTotal = (q.actual as { grams: number }).grams;
      if (ded && spoolId && ded.spoolId === spoolId && realTotal > ded.grams) {
        const extra = Math.round((realTotal - ded.grams) * 10) / 10;
        const c = adjustSpool(spoolId, -extra, { type: 'scarico_lavoro', quoteId: String(q.id), note: `Consumo reale oltre il previsto (${realTotal} g)`, ...stockActor });
        if (c) { inventory.push(c); ded.grams = realTotal; }
      }
    } else {
      if (spoolId && log.grams > 0) {
        const c = adjustSpool(spoolId, -log.grams, { type: 'scarto', quoteId: String(q.id), note: `Stampa ${outcome}${log.note ? `: ${log.note}` : ''}`, ...stockActor });
        if (c) inventory.push(c);
      }
      prod.failures = [...(prod.failures || []), { id: log.id, at: log.end, grams: log.grams, minutes, reason: `Stampa ${outcome}${log.note ? `: ${log.note}` : ''}`, spoolId: spoolId || undefined, printerId: printer.id }];
    }

    const updatedPrinter = addPrinterHours(printer.id, minutes / 60);
    q.printLogs = [...((q.printLogs as PrintLog[] | undefined) || []), log];
    q.production = prod;
    touchQuote(q);
    writeQuotes(quotes);

    logActivity(actor.label, 'produzione', String(q.id), `"${q.name}": stampa ${outcome} su ${printer.name}, ${minutes} min, ${log.grams} g`);
    if (statusFrom) emitWebhook('quote.status_changed', { id: q.id, name: q.name, from: statusFrom, to: 'in_stampa' });
    else emitWebhook('quote.updated', { id: q.id, name: q.name, changed: ['printLogs'] });

    return NextResponse.json({
      success: true,
      log,
      printer: updatedPrinter ? { id: updatedPrinter.id, name: updatedPrinter.name, totalPrintHours: updatedPrinter.totalPrintHours } : null,
      inventory,
      quote: quoteView(q),
    }, { status: 201 });
  });
}
