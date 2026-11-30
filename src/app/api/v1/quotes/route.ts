import { NextRequest, NextResponse } from 'next/server';
import { readQuotes, writeQuotes, summarizeQuote, JOB_STATUSES, type JobStatus, type QuoteRecord } from '@/lib/labData';
import { broadcastLabNotification } from '@/lib/notification-bus';
import { newOrderCode } from '@/lib/orderCode';
import { requestActor } from '@/lib/requestActor';
import { applyQuoteFields, recalcQuote, quoteView } from '@/lib/quoteFields';
import { deductForQuote } from '@/lib/quoteOps';
import { err, unauthorized, idempotent, readJsonBody, etagOf } from '@/lib/apiHelpers';
import { readClients, writeClients, attachClient } from '@/lib/clientsStore';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';

/**
 * GET /api/v1/quotes?status=in_attesa&client=mario&clientId=...&q=supporto&limit=50
 * Elenco preventivi e lavori, dal più recente.
 */
export async function GET(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  const params = request.nextUrl.searchParams;
  const status = params.get('status');
  const client = params.get('client')?.toLowerCase();
  const clientId = params.get('clientId');
  const query = params.get('q')?.toLowerCase();
  const limit = Math.min(Math.max(Number(params.get('limit')) || 50, 1), 500);

  if (status && !JOB_STATUSES.includes(status as JobStatus)) {
    return err(400, `status non valido, valori ammessi: ${JOB_STATUSES.join(', ')}`);
  }
  readClients();
  const items = readQuotes()
    .filter(q => (clientId ? q.clientId === clientId : true))
    .map(q => ({ ...summarizeQuote(q), clientId: (q.clientId as string) || null, updatedAt: (q.updatedAt as string) || null, version: Number(q.version) || 1 }))
    .filter(q => (status ? q.status === status : true))
    .filter(q => (client ? q.clientName.toLowerCase().includes(client) : true))
    .filter(q => (query ? `${q.name} ${q.material} ${q.clientName} ${q.id}`.toLowerCase().includes(query) : true))
    .reverse();

  return NextResponse.json({ total: items.length, items: items.slice(0, limit) });
}

/**
 * POST /api/v1/quotes: crea un lavoro con tutti i campi (name obbligatorio, cliente con clientId o clientName).
 * Senza totalCalculated il prezzo viene calcolato con le impostazioni del calcolatore.
 * Supporta Idempotency-Key.
 */
export async function POST(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { text, json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');

  return idempotent(request, actor, text, async () => {
    if (!String(body.name || '').trim()) return err(400, 'name è obbligatorio');
    if (!body.clientId && !String(body.clientName || '').trim()) return err(400, 'Indica clientId oppure clientName');

    const quotes = readQuotes();
    const now = new Date();
    const id = newOrderCode(new Set(quotes.map(q => String(q.id))));
    const q: QuoteRecord = {
      id, name: '', clientName: '', clientContact: '', pricingType: 'richiesta_cliente', makerWorldUrl: '', material: 'PLA',
      spoolId: '', spoolCost: 25, weight: 0, multiColor: false, colorChanges: 0, purgeWeight: 0, hours: 0, mins: 0, prepMins: 0, postMins: 0,
      extraBom: [], cadCost: 0, urgencyCost: 0, discount: 0, roundingMode: 'none', roundingStep: 0.5, quantity: 1,
      savedAt: now.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      totalCalculated: 0, estimatedProfit: 0, status: 'richiesta', inventoryDeducted: false,
      createdAt: now.toISOString(), updatedAt: now.toISOString(), version: 1, source: actor.label,
    };
    // Compatibilità: printTimeMinutes e weightGrams della prima versione dell'API
    const input = { ...body };
    if (input.printTimeMinutes !== undefined && input.hours === undefined) {
      const m = Math.max(0, Number(input.printTimeMinutes) || 0);
      input.hours = Math.floor(m / 60);
      input.mins = Math.round(m % 60);
    }
    if (input.weightGrams !== undefined && input.weight === undefined) input.weight = input.weightGrams;
    if (input.color !== undefined && input.preferredColor === undefined) input.preferredColor = input.color;

    const { errors } = applyQuoteFields(q, input);
    if (errors.length) return err(400, errors.join('; '), { errors });

    const clients = readClients();
    if (attachClient(q, clients).created) writeClients(clients);
    const totals = body.totalCalculated !== undefined ? undefined : recalcQuote(q);
    if (body.totalCalculated !== undefined) q.totalCalculated = Math.max(0, Number(body.totalCalculated) || 0);

    const inventory = (q.status === 'in_stampa' || q.status === 'saldato') ? deductForQuote(q, { user: actor.user, apiKey: actor.apiKey }) : [];
    writeQuotes([q, ...quotes]);

    logActivity(actor.label, 'lavori', id, `Nuovo lavoro via API: "${q.name}" per ${q.clientName}`);
    emitWebhook('quote.created', { quote: quoteView(q) });
    try {
      broadcastLabNotification({
        type: 'quote_request', title: 'Nuovo lavoro via API', projectName: q.name, clientName: String(q.clientName || ''),
        clientContact: String(q.clientContact || ''), totalCalculated: Number(q.totalCalculated) || 0, material: String(q.material || ''),
        dateStr: String(q.savedAt || ''), trackingUrl: `/ordine?code=${id}`,
      });
    } catch { /* notifica facoltativa */ }

    return NextResponse.json(
      { success: true, id, trackingUrl: `/ordine?code=${id}`, quote: quoteView(q), ...(totals ? { totals } : {}), inventory },
      { status: 201, headers: { ETag: etagOf(id, 1) } },
    );
  });
}
