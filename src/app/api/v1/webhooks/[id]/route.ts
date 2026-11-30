import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { readWebhooks, writeWebhooks, publicWebhook, emitTestWebhook, WEBHOOK_EVENTS, type WebhookEvent } from '@/lib/webhooks';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { assertPublicUrl } from '@/lib/modelImport';

/**
 * PATCH /api/v1/webhooks/{id} { url?, events?, description?, active?, rotateSecret?: true, test?: true }
 * rotateSecret restituisce il nuovo segreto; test invia subito un evento "ping" firmato.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<'/api/v1/webhooks/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  if (actor.role !== 'admin') return err(403, 'Solo gli amministratori gestiscono i webhook');
  const { id } = await ctx.params;
  const { json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');
  const list = readWebhooks();
  const h = list.find(x => x.id === id);
  if (!h) return err(404, 'Webhook non trovato');
  if (b.url !== undefined) {
    const url = String(b.url).trim();
    if (!/^https:\/\//i.test(url)) return err(400, "L'URL deve iniziare con https://");
    try { await assertPublicUrl(url); } catch (e) { return err(400, e instanceof Error ? e.message : 'URL non raggiungibile'); }
    h.url = url;
  }
  if (b.events !== undefined) {
    const events = (Array.isArray(b.events) ? b.events : []).filter((e: unknown): e is WebhookEvent => WEBHOOK_EVENTS.includes(e as WebhookEvent));
    if (!events.length) return err(400, `Indica almeno un evento: ${WEBHOOK_EVENTS.join(', ')}`);
    h.events = [...new Set(events)] as WebhookEvent[];
  }
  if (b.description !== undefined) h.description = String(b.description).slice(0, 200);
  if (b.active !== undefined) { h.active = Boolean(b.active); if (h.active) h.failures = 0; }
  let secret: string | undefined;
  if (b.rotateSecret === true) { secret = `whsec_${crypto.randomBytes(24).toString('base64url')}`; h.secret = secret; }
  writeWebhooks(list);
  logActivity(actor.label, 'integrazioni', id, `Webhook modificato (${new URL(h.url).host})${secret ? ', segreto rigenerato' : ''}`);
  const test = b.test === true ? await emitTestWebhook(h.id) : undefined;
  return NextResponse.json({ success: true, webhook: publicWebhook(readWebhooks().find(x => x.id === id) || h), ...(secret ? { secret } : {}), ...(test ? { test } : {}) });
}

export async function DELETE(request: NextRequest, ctx: RouteContext<'/api/v1/webhooks/[id]'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  if (actor.role !== 'admin') return err(403, 'Solo gli amministratori gestiscono i webhook');
  const { id } = await ctx.params;
  const list = readWebhooks();
  const h = list.find(x => x.id === id);
  if (!h) return err(404, 'Webhook non trovato');
  writeWebhooks(list.filter(x => x.id !== id));
  logActivity(actor.label, 'integrazioni', id, `Webhook eliminato (${new URL(h.url).host})`);
  return NextResponse.json({ success: true });
}
