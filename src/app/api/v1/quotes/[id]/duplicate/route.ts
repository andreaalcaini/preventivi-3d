import { NextRequest, NextResponse } from 'next/server';
import { readQuotes, writeQuotes, type QuoteRecord } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { newOrderCode } from '@/lib/orderCode';
import { copyQuoteFiles } from '@/lib/quoteFiles';
import { quoteView } from '@/lib/quoteFields';
import { err, unauthorized, idempotent, readJsonBody, etagOf } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';

/**
 * POST /api/v1/quotes/{id}/duplicate: copia del lavoro (dati, distinta e allegati) in stato "richiesta".
 * Non copia pagamenti, produzione, consuntivo né lo scarico di magazzino. Corpo facoltativo: { name, quantity, clientId }.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/duplicate'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { text, json } = await readJsonBody(request);
  const body = json || {};
  return idempotent(request, actor, text, async () => {
    const quotes = readQuotes();
    const src = quotes.find(x => String(x.id) === id);
    if (!src) return err(404, 'Preventivo non trovato');
    const now = new Date();
    const copyId = newOrderCode(new Set(quotes.map(q => String(q.id))));
    const omit = ['payments', 'production', 'actual', 'deduction', 'files', 'printLogs', 'slicerAnalysis', 'catalogItemId'];
    const copy: QuoteRecord = Object.fromEntries(Object.entries(src).filter(([k]) => !omit.includes(k))) as QuoteRecord;
    Object.assign(copy, {
      id: copyId,
      name: typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 200) : `${src.name} (copia)`,
      status: 'richiesta',
      inventoryDeducted: false,
      savedAt: now.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      version: 1,
      duplicatedFrom: src.id,
    });
    if (Number(body.quantity) >= 1) copy.quantity = Math.round(Number(body.quantity));
    copyQuoteFiles(src, copy);
    writeQuotes([copy, ...quotes]);
    logActivity(actor.label, 'lavori', copyId, `Duplicato "${src.name}" (${src.id}) → ${copyId}`);
    emitWebhook('quote.created', { quote: quoteView(copy), duplicatedFrom: src.id });
    return NextResponse.json({ success: true, quote: quoteView(copy) }, { status: 201, headers: { ETag: etagOf(copyId, 1) } });
  });
}
