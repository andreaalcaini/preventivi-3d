import { NextRequest, NextResponse } from 'next/server';
import { readQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { getClient } from '@/lib/clientsStore';
import { paidAmount, balanceOf, type Payment } from '@/lib/quoteOps';
import { buildPdf, type PdfText, type PdfLine } from '@/lib/simplePdf';
import { err, unauthorized } from '@/lib/apiHelpers';
import { requestOrigin } from '@/lib/requestOrigin';

const eur = (v: number) => `€ ${v.toFixed(2).replace('.', ',')}`;

/**
 * GET /api/v1/quotes/{id}/document?type=preventivo|ricevuta: PDF del documento.
 * Documento informativo, non è una fattura.
 */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/document'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const type = request.nextUrl.searchParams.get('type') === 'ricevuta' ? 'ricevuta' : 'preventivo';
  const q = readQuotes().find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  const client = q.clientId ? getClient(String(q.clientId)) : null;

  const texts: PdfText[] = [];
  const lines: PdfLine[] = [];
  const L = 56, R = 539;
  let y = 790;
  const host = new URL(requestOrigin(request)).host;

  texts.push({ x: L, y, text: 'Preventivi 3D', size: 11, bold: true });
  texts.push({ x: R, y, text: host, size: 9, align: 'right', color: [0.4, 0.4, 0.38] });
  y -= 46;
  texts.push({ x: L, y, text: type === 'ricevuta' ? 'Ricevuta' : 'Preventivo', size: 24, bold: true });
  texts.push({ x: R, y: y + 6, text: `Codice ${q.id}`, size: 10, align: 'right' });
  texts.push({ x: R, y: y - 8, text: `Data ${new Date().toLocaleDateString('it-IT')}`, size: 10, align: 'right' });
  y -= 36;

  texts.push({ x: L, y, text: 'Cliente', size: 9, color: [0.4, 0.4, 0.38] });
  y -= 15;
  const clientLines = [
    client?.company || '',
    client?.name || String(q.clientName || 'Cliente'),
    client?.vatNumber ? `P.IVA ${client.vatNumber}` : '',
    client?.taxCode ? `C.F. ${client.taxCode}` : '',
    client?.address || '',
    [client?.email, client?.phone].filter(Boolean).join(' · ') || String(q.clientContact || ''),
  ].filter(Boolean);
  for (const [i, l] of clientLines.entries()) { texts.push({ x: L, y, text: l, size: 10.5, bold: i === 0 }); y -= 14; }
  y -= 18;

  lines.push({ x1: L, y1: y + 10, x2: R, y2: y + 10 });
  texts.push({ x: L, y, text: 'Descrizione', size: 9, color: [0.4, 0.4, 0.38] });
  texts.push({ x: 380, y, text: 'Q.tà', size: 9, align: 'right', color: [0.4, 0.4, 0.38] });
  texts.push({ x: 460, y, text: 'Prezzo', size: 9, align: 'right', color: [0.4, 0.4, 0.38] });
  texts.push({ x: R, y, text: 'Totale', size: 9, align: 'right', color: [0.4, 0.4, 0.38] });
  y -= 8;
  lines.push({ x1: L, y1: y, x2: R, y2: y });
  y -= 18;

  const qty = Math.max(1, Number(q.quantity) || 1);
  const total = Math.round((Number(q.totalCalculated) || 0) * 100) / 100;
  texts.push({ x: L, y, text: String(q.name).slice(0, 60), size: 10.5, bold: true });
  texts.push({ x: 380, y, text: String(qty), size: 10.5, align: 'right' });
  texts.push({ x: 460, y, text: eur(total / qty), size: 10.5, align: 'right' });
  texts.push({ x: R, y, text: eur(total), size: 10.5, align: 'right' });
  y -= 14;
  const minutes = ((Number(q.hours) || 0) * 60 + (Number(q.mins) || 0));
  const details = [
    [q.material, q.preferredColor].filter(Boolean).join(' · '),
    minutes ? `Tempo di stampa ${Math.floor(minutes / 60)}h ${minutes % 60}m per pezzo` : '',
    Number(q.weight) ? `Filamento ${q.weight} g per pezzo` : '',
  ].filter(Boolean);
  for (const d of details) { texts.push({ x: L, y, text: String(d), size: 9, color: [0.35, 0.35, 0.33] }); y -= 12; }
  for (const b of (q.extraBom || []) as Array<{ name: string; qty: number | string }>) {
    texts.push({ x: L + 10, y, text: `Incluso: ${b.qty} × ${b.name}`.slice(0, 80), size: 9, color: [0.35, 0.35, 0.33] });
    y -= 12;
  }
  y -= 8;
  lines.push({ x1: L, y1: y, x2: R, y2: y });
  y -= 20;

  texts.push({ x: 460, y, text: 'Totale', size: 12, bold: true, align: 'right' });
  texts.push({ x: R, y, text: eur(total), size: 12, bold: true, align: 'right' });
  y -= 22;

  if (type === 'ricevuta') {
    const payments = (q.payments as Payment[] | undefined) || [];
    texts.push({ x: L, y, text: 'Pagamenti', size: 9, color: [0.4, 0.4, 0.38] });
    y -= 15;
    if (payments.length === 0 && q.status === 'saldato') { texts.push({ x: L, y, text: 'Lavoro saldato', size: 10 }); y -= 14; }
    for (const p of payments) {
      texts.push({ x: L, y, text: `${new Date(p.date).toLocaleDateString('it-IT')} · ${p.method}${p.note ? ` · ${p.note}` : ''}`.slice(0, 70), size: 10 });
      texts.push({ x: R, y, text: eur(p.amount), size: 10, align: 'right' });
      y -= 14;
    }
    y -= 6;
    const paid = q.status === 'saldato' && payments.length === 0 ? total : paidAmount(q);
    const balance = q.status === 'saldato' ? 0 : balanceOf(q);
    texts.push({ x: 460, y, text: 'Pagato', size: 10.5, align: 'right' });
    texts.push({ x: R, y, text: eur(paid), size: 10.5, align: 'right' });
    y -= 15;
    texts.push({ x: 460, y, text: 'Da saldare', size: 10.5, bold: true, align: 'right' });
    texts.push({ x: R, y, text: eur(balance), size: 10.5, bold: true, align: 'right' });
    y -= 20;
  } else if (q.description) {
    y -= 6;
    texts.push({ x: L, y, text: 'Note', size: 9, color: [0.4, 0.4, 0.38] });
    y -= 14;
    for (const chunk of String(q.description).match(/.{1,95}(\s|$)/g)?.slice(0, 8) || []) { texts.push({ x: L, y, text: chunk.trim(), size: 9.5 }); y -= 12; }
  }

  texts.push({ x: L, y: 60, text: 'Documento informativo generato dal gestionale Preventivi 3D. Non costituisce fattura.', size: 8, color: [0.45, 0.45, 0.43] });
  texts.push({ x: L, y: 48, text: `Stato dell'ordine: ${host}/ordine?code=${q.id}`, size: 8, color: [0.45, 0.45, 0.43] });

  const pdf = buildPdf([{ texts, lines }]);
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${type}-${q.id}.pdf"`,
      'Cache-Control': 'no-store',
    },
  });
}
