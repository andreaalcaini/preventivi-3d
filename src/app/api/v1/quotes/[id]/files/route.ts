import { NextRequest, NextResponse } from 'next/server';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { listQuoteFiles, storeQuoteFile, MAX_FILE_BYTES, type FileKind } from '@/lib/quoteFiles';
import { touchQuote } from '@/lib/quoteOps';
import { err, unauthorized } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { emitWebhook } from '@/lib/webhooks';

/** GET /api/v1/quotes/{id}/files: allegati del lavoro e modelli caricati dal portale. */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/files'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const q = readQuotes().find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  return NextResponse.json({ items: listQuoteFiles(q) });
}

/** POST multipart/form-data: campo `file`, campo facoltativo `kind` (model | sliced | image | other). Massimo 150 MB. */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/quotes/[id]/files'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return err(400, 'Invia il file nel campo "file" (multipart/form-data)');
  if (file.size > MAX_FILE_BYTES) return err(413, 'File troppo grande (massimo 150 MB)');
  const kindRaw = String(form?.get('kind') || '');
  if (kindRaw && !['model', 'sliced', 'image', 'other'].includes(kindRaw)) return err(400, 'kind ammessi: model, sliced, image, other');

  const quotes = readQuotes();
  const q = quotes.find(x => String(x.id) === id);
  if (!q) return err(404, 'Preventivo non trovato');
  const stored = storeQuoteFile(q, file.name, Buffer.from(await file.arrayBuffer()), (kindRaw || undefined) as FileKind | undefined, actor.label, file.type);
  touchQuote(q);
  writeQuotes(quotes);
  logActivity(actor.label, 'lavori', String(q.id), `"${q.name}": caricato file ${stored.name} (${stored.kind})`);
  emitWebhook('file.uploaded', { quoteId: q.id, file: stored });
  return NextResponse.json({ success: true, file: stored }, { status: 201 });
}
