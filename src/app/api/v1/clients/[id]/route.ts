import { NextRequest } from 'next/server';
import { getClient, clientStats, updateClient, deleteClient } from '@/lib/clientsStore';
import { readQuotes, summarizeQuote } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, withEtag, checkIfMatch, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/** GET /api/v1/clients/{id}: scheda, totali e lavori collegati. */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/clients/[id]'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const c = getClient(id);
  if (!c) return err(404, 'Cliente non trovato');
  const quotes = readQuotes();
  const jobs = quotes.filter(q => (q as { clientId?: string }).clientId === id).map(summarizeQuote);
  return withEtag({ ...c, stats: clientStats(id, quotes as unknown as Parameters<typeof clientStats>[1]), jobs }, c.id, c.version);
}

/** PATCH: modifica qualsiasi campo; cambiando il nome si aggiornano anche i lavori collegati. If-Match facoltativo. */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/v1/clients/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const c = getClient(id);
  if (!c) return err(404, 'Cliente non trovato');
  const conflict = checkIfMatch(request, c.id, c.version);
  if (conflict) return conflict;
  const { json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');
  const r = updateClient(id, body);
  if ('error' in r) return err(r.status, r.error);
  logActivity(actor.label, 'clienti', id, `Cliente modificato via API: ${r.client.name}${r.renamedJobs ? ` (${r.renamedJobs} lavori rinominati)` : ''}`);
  return withEtag({ success: true, client: r.client, renamedJobs: r.renamedJobs }, r.client.id, r.client.version);
}

/** DELETE: elimina la scheda se non ha lavori (altrimenti 409: unirla prima a un altro cliente). */
export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/clients/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const c = getClient(id);
  const r = deleteClient(id);
  if ('error' in r) return err(r.status, r.error);
  logActivity(actor.label, 'clienti', id, `Cliente eliminato via API: ${c?.name || id}`);
  return Response.json({ success: true });
}
