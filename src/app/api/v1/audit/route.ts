import { NextRequest, NextResponse } from 'next/server';
import { readAudit } from '@/lib/apiKeys';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized } from '@/lib/apiHelpers';

/**
 * GET /api/v1/audit?keyId=&owner=&method=PATCH&status=4xx&from=&to=&limit=200
 * Registro di tutte le richieste fatte con le chiavi API (anche quelle rifiutate). Solo amministratori.
 */
export async function GET(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  if (actor.role !== 'admin') return err(403, 'Il registro accessi è riservato agli amministratori');
  const p = request.nextUrl.searchParams;
  const from = p.get('from') ? Date.parse(String(p.get('from'))) : NaN;
  const toRaw = p.get('to');
  const to = toRaw ? Date.parse(toRaw.length === 10 ? `${toRaw}T23:59:59.999Z` : toRaw) : NaN;
  const status = p.get('status');
  const limit = Math.min(Math.max(Number(p.get('limit')) || 200, 1), 5000);
  const items = readAudit()
    .filter(e => (p.get('keyId') ? e.keyId === p.get('keyId') : true))
    .filter(e => (p.get('owner') ? e.owner === p.get('owner') : true))
    .filter(e => (p.get('method') ? e.method === String(p.get('method')).toUpperCase() : true))
    .filter(e => (p.get('path') ? e.path.startsWith(String(p.get('path'))) : true))
    .filter(e => {
      if (!status) return true;
      if (/^\dxx$/i.test(status)) return Math.floor(e.status / 100) === Number(status[0]);
      return e.status === Number(status);
    })
    .filter(e => (Number.isFinite(from) ? Date.parse(e.at) >= from : true))
    .filter(e => (Number.isFinite(to) ? Date.parse(e.at) <= to : true));
  return NextResponse.json({ total: items.length, items: items.slice(0, limit) });
}
