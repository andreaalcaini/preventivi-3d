import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken, SESSION_COOKIE_NAME } from '@/lib/auth';
import { readClients, clientStats, createClient, updateClient, deleteClient, mergeClients, findClientByName } from '@/lib/clientsStore';
import { readQuotes } from '@/lib/labData';
import { logActivity } from '@/lib/activity';

function session(request: NextRequest) {
  return verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
}
const fail = (r: { error: string; status: number }) => NextResponse.json({ error: r.error }, { status: r.status });

/**
 * GET /api/clients: tutte le schede (anche senza lavori) con i totali.
 * GET /api/clients?id=... oppure ?name=Mario: una scheda (compatibilità con la vecchia scheda per nome).
 */
export async function GET(request: NextRequest) {
  if (!session(request)) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  const clients = readClients();
  const quotes = readQuotes() as unknown as Parameters<typeof clientStats>[1];
  const id = request.nextUrl.searchParams.get('id');
  const name = request.nextUrl.searchParams.get('name');
  if (id || name) {
    const c = id ? clients.find(x => x.id === id) : findClientByName(String(name));
    return NextResponse.json({ client: c ? { ...c, stats: clientStats(c.id, quotes) } : null, profile: c || null });
  }
  return NextResponse.json({ clients: clients.map(c => ({ ...c, stats: clientStats(c.id, quotes) })) });
}

/** POST { name, company, vatNumber, taxCode, email, phone, address, contacts, notes, tags }: nuova scheda. */
export async function POST(request: NextRequest) {
  const s = session(request);
  if (!s) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Dati mancanti' }, { status: 400 });
  if (body.mergeFrom && body.mergeInto) {
    const r = mergeClients(String(body.mergeFrom), String(body.mergeInto));
    if ('error' in r) return fail(r);
    logActivity(s.username, 'clienti', r.client.id, `Clienti uniti in ${r.client.name} (${r.movedJobs} lavori spostati)`);
    return NextResponse.json(r);
  }
  const r = createClient(body);
  if ('error' in r) return fail(r);
  logActivity(s.username, 'clienti', r.id, `Nuovo cliente: ${r.name}`);
  return NextResponse.json({ client: r }, { status: 201 });
}

/** PUT { id, ...campi }: modifica (anche il nome, propagato ai lavori). Senza id usa il nome (vecchia scheda). */
export async function PUT(request: NextRequest) {
  const s = session(request);
  if (!s) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Dati mancanti' }, { status: 400 });
  let id = body.id ? String(body.id) : '';
  if (!id && body.name) id = findClientByName(String(body.name))?.id || '';
  if (!id) {
    const created = createClient(body);
    if ('error' in created) return fail(created);
    return NextResponse.json({ client: created, profile: created });
  }
  const r = updateClient(id, body);
  if ('error' in r) return fail(r);
  logActivity(s.username, 'clienti', id, `Scheda cliente aggiornata: ${r.client.name}${r.renamedJobs ? ` (nome aggiornato in ${r.renamedJobs} lavori)` : ''}`);
  return NextResponse.json({ ...r, profile: r.client });
}

/** DELETE ?id=...: elimina una scheda senza lavori. */
export async function DELETE(request: NextRequest) {
  const s = session(request);
  if (!s) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  const id = request.nextUrl.searchParams.get('id') || '';
  const c = readClients().find(x => x.id === id);
  const r = deleteClient(id);
  if ('error' in r) return fail(r);
  logActivity(s.username, 'clienti', id, `Cliente eliminato: ${c?.name || id}`);
  return NextResponse.json({ success: true });
}
