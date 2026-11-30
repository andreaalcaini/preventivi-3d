import { NextRequest, NextResponse } from 'next/server';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { newPayment, paidAmount, balanceOf, deductForQuote, touchQuote, type Payment } from '@/lib/quoteOps';
import { err, unauthorized, idempotent, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';

function summary(q: Record<string, unknown>) {
  return {
    total: Math.round((Number(q.totalCalculated) || 0) * 100) / 100,
    paid: paidAmount(q as never),
    balance: balanceOf(q as never),
    status: q.status || 'in_attesa',
    items: (q.payments as Payment[] | undefined) || [],
  };
}

/** GET /api/v1/quotes/{id}/payments: pagamenti registrati, totale pagato e saldo. */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/payments'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const q = readQuotes().find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  return NextResponse.json(summary(q));
}

/**
 * POST /api/v1/quotes/{id}/payments { amount, date?, method?, note? }: registra un acconto o il saldo.
 * Quando il saldo arriva a zero il lavoro passa a "saldato" (con scarico del magazzino se non ancora fatto).
 * Supporta Idempotency-Key.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/payments'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { text, json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');
  return idempotent(request, actor, text, async () => {
    const quotes = readQuotes();
    const q = quotes.find(x => String(x.id) === id);
    if (!q) return err(404, 'Preventivo non trovato');
    const p = newPayment(body as { amount: unknown }, actor.label);
    if ('error' in p) return err(400, p.error);
    const balanceBefore = balanceOf(q);
    if (p.amount > balanceBefore + 0.005 && balanceBefore > 0) return err(400, `L'importo supera il saldo da pagare (€${balanceBefore.toFixed(2)})`);
    q.payments = [...((q.payments as Payment[] | undefined) || []), p];
    let statusChanged = false;
    if (balanceOf(q) <= 0.005 && q.status !== 'saldato') {
      const from = q.status || 'in_attesa';
      q.status = 'saldato';
      deductForQuote(q, { user: actor.user, apiKey: actor.apiKey });
      statusChanged = true;
      emitWebhook('quote.status_changed', { id: q.id, name: q.name, from, to: 'saldato' });
    }
    touchQuote(q);
    writeQuotes(quotes);
    logActivity(actor.label, 'lavori', String(q.id), `"${q.name}": pagamento €${p.amount.toFixed(2)} (${p.method}), saldo €${balanceOf(q).toFixed(2)}${statusChanged ? ', saldato' : ''}`);
    emitWebhook('payment.recorded', { quoteId: q.id, payment: p, balance: balanceOf(q) });
    return NextResponse.json({ success: true, payment: p, ...summary(q) }, { status: 201 });
  });
}
