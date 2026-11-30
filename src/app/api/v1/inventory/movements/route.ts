import { NextRequest, NextResponse } from 'next/server';
import { readMovements, type MovementType } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { unauthorized } from '@/lib/apiHelpers';

/**
 * GET /api/v1/inventory/movements?spoolId=&hardwareId=&quoteId=&from=2026-11-01&to=2026-11-30&type=pesata&limit=200
 * Storico dei movimenti di magazzino, dal più recente: delta, saldo dopo il movimento, tipo, lavoro, autore, nota.
 */
export async function GET(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  const p = request.nextUrl.searchParams;
  const from = p.get('from') ? Date.parse(String(p.get('from'))) : null;
  const toRaw = p.get('to');
  const to = toRaw ? Date.parse(toRaw.length === 10 ? `${toRaw}T23:59:59.999Z` : toRaw) : null;
  const type = p.get('type') as MovementType | null;
  const limit = Math.min(Math.max(Number(p.get('limit')) || 200, 1), 5000);
  const items = readMovements()
    .filter(m => (p.get('spoolId') ? m.spoolId === p.get('spoolId') : true))
    .filter(m => (p.get('hardwareId') ? m.hardwareId === p.get('hardwareId') : true))
    .filter(m => (p.get('quoteId') ? m.quoteId === p.get('quoteId') : true))
    .filter(m => (type ? m.type === type : true))
    .filter(m => (from !== null && Number.isFinite(from) ? Date.parse(m.date) >= from : true))
    .filter(m => (to !== null && Number.isFinite(to) ? Date.parse(m.date) <= to : true));
  return NextResponse.json({ total: items.length, items: items.slice(0, limit) });
}
