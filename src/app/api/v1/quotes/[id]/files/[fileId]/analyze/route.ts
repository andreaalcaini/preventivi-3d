import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { readQuoteFile, listQuoteFiles } from '@/lib/quoteFiles';
import { analyzeSlicedFile } from '@/lib/plateAnalysis';
import { reconcileQuoteStock, touchQuote } from '@/lib/quoteOps';
import { recalcQuote, quoteView } from '@/lib/quoteFields';
import { err, unauthorized } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';

/**
 * POST /api/v1/quotes/{id}/files/{fileId}/analyze[?apply=true]
 * Legge da un file slicato peso, tempo e filamento di ogni piatto. Con apply=true li scrive nel lavoro
 * (peso e tempo per pezzo, materiale, multicolore), ricalcola il prezzo e riallinea il magazzino se era già scaricato.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/files/[fileId]/analyze'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id, fileId } = await ctx.params;
  const apply = request.nextUrl.searchParams.get('apply') === 'true';

  const quotes = readQuotes();
  const q = quotes.find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');

  let data: Buffer | null = null;
  let name = '';
  const own = readQuoteFile(q, fileId);
  if (own) { data = own.data; name = own.file.name; }
  else {
    const portal = listQuoteFiles(q).find(f => f.id === fileId && f.url);
    const qs = portal?.url ? new URL(portal.url, 'http://x').searchParams : null;
    const local = qs?.get('file') || qs?.get('name');
    if (portal && local) {
      const p = path.join(process.cwd(), 'data', 'models', path.basename(local));
      if (fs.existsSync(p)) { data = fs.readFileSync(p); name = portal.name; }
    }
  }
  if (!data) return err(404, 'File non trovato');

  let analysis;
  try {
    analysis = await analyzeSlicedFile(data, name);
  } catch (e) {
    return err(422, e instanceof Error ? e.message : 'File non leggibile');
  }
  if (!apply) return NextResponse.json(analysis);

  const qty = Math.max(1, Number(q.quantity) || 1);
  // Il file contiene di solito tutti i pezzi: peso e tempo per pezzo = totale / quantità
  const perPieceG = Math.round((analysis.totalWeightGrams / qty) * 10) / 10;
  const perPieceMin = Math.round(analysis.totalPrintTimeMinutes / qty);
  const before = { weight: q.weight, hours: q.hours, mins: q.mins };
  q.weight = perPieceG;
  q.hours = Math.floor(perPieceMin / 60);
  q.mins = perPieceMin % 60;
  if (analysis.material) q.material = analysis.material;
  q.multiColor = analysis.multiColor;
  q.weightSource = 'slicer';
  q.slicerAnalysis = { fileId, at: new Date().toISOString(), plates: analysis.plates.map(p => ({ index: p.index, name: p.name, weightGrams: p.weightGrams, printTimeMinutes: p.printTimeMinutes, filament: p.filament })) };
  const inventory = reconcileQuoteStock(q, { user: actor.user, apiKey: actor.apiKey });
  const totals = recalcQuote(q);
  touchQuote(q);
  writeQuotes(quotes);
  logActivity(actor.label, 'lavori', String(q.id), `"${q.name}": dati dal file ${name} (${analysis.plates.length} piatti, ${analysis.totalWeightGrams} g, ${analysis.totalPrintTimeMinutes} min); peso ${before.weight} → ${q.weight}`);
  emitWebhook('quote.updated', { id: q.id, name: q.name, changed: ['weight', 'hours', 'mins', 'material'] });
  return NextResponse.json({ ...analysis, applied: true, perPiece: { weightGrams: perPieceG, printTimeMinutes: perPieceMin }, quote: quoteView(q), totals, inventory });
}
