import { NextRequest, NextResponse } from 'next/server';
import { readQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { readActivity } from '@/lib/activity';
import { readMovements } from '@/lib/inventoryStore';
import { err, unauthorized } from '@/lib/apiHelpers';

/** GET /api/v1/quotes/{id}/history: cronologia del lavoro (chi, quando, cosa) e movimenti di magazzino collegati. */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/history'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const q = readQuotes().find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  const events = readActivity().filter(e => e.ref === id).map(e => ({ date: e.at, user: e.user, area: e.area, description: e.text }));
  const movements = readMovements().filter(m => m.quoteId === id);
  return NextResponse.json({
    id,
    createdAt: q.createdAt || null,
    updatedAt: q.updatedAt || null,
    version: Number(q.version) || 1,
    events,
    inventoryMovements: movements,
  });
}
