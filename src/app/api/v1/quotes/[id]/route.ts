import { NextRequest } from 'next/server';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { applyQuoteFields, recalcQuote, quoteView } from '@/lib/quoteFields';
import { deductForQuote, reconcileQuoteStock, restockQuote, touchQuote, quoteVersion, archiveQuote, type StockChange } from '@/lib/quoteOps';
import { err, unauthorized, withEtag, checkIfMatch, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';
import { readClients } from '@/lib/clientsStore';

const STOCK_FIELDS = ['weight', 'purgeWeight', 'quantity', 'spoolId', 'extraBom'];

function describe(c: StockChange) {
  return 'deltaGrams' in c
    ? { spoolId: c.spoolId, deltaGrams: c.deltaGrams, balanceAfter: c.balanceAfter, reason: c.reason }
    : { hardwareId: c.hardwareId, deltaQty: c.deltaQty, balanceAfter: c.balanceAfter, reason: c.reason };
}

/** GET /api/v1/quotes/{id}: dettaglio completo con ETag. */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  readClients();
  const q = readQuotes().find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  return withEtag(quoteView(q), String(q.id), quoteVersion(q));
}

/**
 * PATCH /api/v1/quotes/{id}: modifica qualsiasi campo del lavoro (If-Match facoltativo).
 * Se il lavoro aveva già scaricato il magazzino e cambiano peso, bobina, quantità o distinta,
 * scarica o reintegra la differenza e lo riporta in `inventory`. Con ?recalculate=true ricalcola anche il prezzo.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');

  const quotes = readQuotes();
  const q = quotes.find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  const conflict = checkIfMatch(request, String(q.id), quoteVersion(q));
  if (conflict) return conflict;

  const prevStatus = q.status || 'in_attesa';
  const { changed, errors } = applyQuoteFields(q, body);
  if (errors.length) return err(400, errors.join('; '), { errors });

  const stockActor = { user: actor.user, apiKey: actor.apiKey };
  const inventory: StockChange[] = [];
  if (q.inventoryDeducted && changed.some(k => STOCK_FIELDS.includes(k))) inventory.push(...reconcileQuoteStock(q, stockActor));
  if ((q.status === 'in_stampa' || q.status === 'saldato') && !q.inventoryDeducted) inventory.push(...deductForQuote(q, stockActor));

  let totals: ReturnType<typeof recalcQuote> | undefined;
  if (request.nextUrl.searchParams.get('recalculate') === 'true') totals = recalcQuote(q);
  if (changed.length || totals) touchQuote(q);
  writeQuotes(quotes);

  if (changed.length) {
    logActivity(actor.label, 'lavori', String(q.id), `"${q.name}" modificato via API: ${changed.join(', ')}`);
    if ((q.status || 'in_attesa') !== prevStatus) emitWebhook('quote.status_changed', { id: q.id, name: q.name, from: prevStatus, to: q.status });
    else emitWebhook('quote.updated', { id: q.id, name: q.name, changed });
  }
  return withEtag({ success: true, changed, quote: quoteView(q), inventory: inventory.map(describe), ...(totals ? { totals } : {}) }, String(q.id), quoteVersion(q));
}

/**
 * DELETE /api/v1/quotes/{id}: annulla il lavoro. Se aveva scaricato il magazzino lo reintegra,
 * poi lo sposta nell'archivio (data/quotes_archive.json) invece di cancellarlo.
 */
export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const quotes = readQuotes();
  const q = quotes.find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  const conflict = checkIfMatch(request, String(q.id), quoteVersion(q));
  if (conflict) return conflict;
  const inventory = restockQuote(q, { user: actor.user, apiKey: actor.apiKey });
  archiveQuote(q, actor.label, String(request.nextUrl.searchParams.get('reason') || 'Annullato via API'));
  writeQuotes(quotes.filter(x => x !== q));
  logActivity(actor.label, 'lavori', String(q.id), `Annullato "${q.name}"${inventory.length ? ' (magazzino reintegrato)' : ''}`);
  emitWebhook('quote.deleted', { id: q.id, name: q.name });
  return Response.json({ success: true, archived: true, inventory: inventory.map(describe) });
}
