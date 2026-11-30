import { NextRequest, NextResponse } from 'next/server';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { recalcQuote, quoteView } from '@/lib/quoteFields';
import { touchQuote, quoteVersion } from '@/lib/quoteOps';
import { err, unauthorized, checkIfMatch, etagOf } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';

/** POST /api/v1/quotes/{id}/recalculate: ricalcola prezzo, costi e utile con i dati attuali e le impostazioni del calcolatore. */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/recalculate'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const quotes = readQuotes();
  const q = quotes.find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  const conflict = checkIfMatch(request, String(q.id), quoteVersion(q));
  if (conflict) return conflict;
  const before = Number(q.totalCalculated) || 0;
  const totals = recalcQuote(q);
  touchQuote(q);
  writeQuotes(quotes);
  if (Math.abs(before - totals.total) >= 0.01) {
    logActivity(actor.label, 'lavori', String(q.id), `"${q.name}": prezzo ricalcolato €${before.toFixed(2)} → €${totals.total.toFixed(2)}`);
    emitWebhook('quote.updated', { id: q.id, name: q.name, changed: ['totalCalculated', 'estimatedProfit'] });
  }
  return NextResponse.json({ success: true, previousTotal: before, totals, quote: quoteView(q) }, { headers: { ETag: etagOf(String(q.id), quoteVersion(q)) } });
}
