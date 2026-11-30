import { NextRequest, NextResponse } from 'next/server';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { listQuoteFiles, readQuoteFile, deleteQuoteFile } from '@/lib/quoteFiles';
import { touchQuote } from '@/lib/quoteOps';
import { err, unauthorized } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

/** GET: scarica il file (i modelli del portale reindirizzano al loro indirizzo). */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/files/[fileId]'>) {
  if (!requestActor(request)) return unauthorized();
  const { id, fileId } = await ctx.params;
  const q = readQuotes().find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  const portal = listQuoteFiles(q).find(f => f.id === fileId && f.readOnly && f.url);
  if (portal?.url) return NextResponse.redirect(new URL(portal.url, request.nextUrl.origin));
  const found = readQuoteFile(q, fileId);
  if (!found) return err(404, 'File non trovato');
  return new NextResponse(new Uint8Array(found.data), {
    headers: {
      'Content-Type': found.file.mime || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${encodeURIComponent(found.file.name)}"`,
      'Content-Length': String(found.data.length),
    },
  });
}

/** DELETE: elimina un allegato (i modelli del portale non si eliminano da qui). */
export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/files/[fileId]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id, fileId } = await ctx.params;
  const quotes = readQuotes();
  const q = quotes.find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  if (fileId.startsWith('portal-')) return err(409, 'I modelli caricati dal cliente nel portale non si eliminano dall\'API');
  const removed = deleteQuoteFile(q, fileId);
  if (!removed) return err(404, 'File non trovato');
  touchQuote(q);
  writeQuotes(quotes);
  logActivity(actor.label, 'lavori', String(q.id), `"${q.name}": eliminato file ${removed.name}`);
  return NextResponse.json({ success: true });
}
