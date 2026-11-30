import { NextRequest, NextResponse } from 'next/server';
import { readClients, clientStats, createClient, mergeClients } from '@/lib/clientsStore';
import { readQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, idempotent, readJsonBody, etagOf } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/**
 * GET /api/v1/clients?q=mario&tag=B2B: schede clienti con id, anagrafica e totali (lavori, totale, pagato, da saldare).
 */
export async function GET(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  const p = request.nextUrl.searchParams;
  const q = p.get('q')?.toLowerCase();
  const tag = p.get('tag')?.toLowerCase();
  const quotes = readQuotes() as unknown as Parameters<typeof clientStats>[1];
  const items = readClients()
    .filter(c => (q ? [c.name, c.company, c.email, c.phone, c.vatNumber, c.taxCode, ...c.contacts.map(x => x.value)].join(' ').toLowerCase().includes(q) : true))
    .filter(c => (tag ? c.tags.some(t => t.toLowerCase() === tag) : true))
    .map(c => {
      const stats = clientStats(c.id, quotes);
      // Campi piatti mantenuti per compatibilità con la versione precedente
      return { ...c, contact: c.email || c.phone || '', ...stats, stats };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return NextResponse.json({ total: items.length, items });
}

/**
 * POST /api/v1/clients { name, company, vatNumber, taxCode, email, phone, address, contacts[], notes, tags[] }
 * oppure { "mergeFrom": id, "mergeInto": id } per unire due schede. Supporta Idempotency-Key.
 */
export async function POST(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { text, json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');
  return idempotent(request, actor, text, async () => {
    if (body.mergeFrom || body.mergeInto) {
      const r = mergeClients(String(body.mergeFrom || ''), String(body.mergeInto || ''));
      if ('error' in r) return err(r.status, r.error);
      logActivity(actor.label, 'clienti', r.client.id, `Clienti uniti via API in ${r.client.name} (${r.movedJobs} lavori)`);
      return NextResponse.json({ success: true, ...r });
    }
    const r = createClient(body);
    if ('error' in r) return err(r.status, r.error);
    logActivity(actor.label, 'clienti', r.id, `Nuovo cliente via API: ${r.name}`);
    return NextResponse.json({ success: true, client: r }, { status: 201, headers: { ETag: etagOf(r.id, r.version) } });
  });
}
