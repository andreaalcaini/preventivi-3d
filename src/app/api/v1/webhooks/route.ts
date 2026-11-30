import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { readWebhooks, writeWebhooks, publicWebhook, WEBHOOK_EVENTS, type Webhook, type WebhookEvent } from '@/lib/webhooks';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';
import { assertPublicUrl } from '@/lib/modelImport';

const MAX_WEBHOOKS = 20;

/** GET /api/v1/webhooks: webhook configurati (il segreto non viene mai restituito dopo la creazione). Solo amministratori. */
export async function GET(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  if (actor.role !== 'admin') return err(403, 'Solo gli amministratori gestiscono i webhook');
  return NextResponse.json({ events: WEBHOOK_EVENTS, items: readWebhooks().map(publicWebhook) });
}

/**
 * POST /api/v1/webhooks { url, events[], description? }: crea un webhook e restituisce UNA SOLA VOLTA il segreto
 * con cui verificare X-P3D-Signature (HMAC-SHA256 del corpo grezzo).
 */
export async function POST(request: NextRequest) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  if (actor.role !== 'admin') return err(403, 'Solo gli amministratori gestiscono i webhook');
  const { json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');
  const url = String(b.url || '').trim();
  if (!/^https:\/\//i.test(url)) return err(400, "L'URL deve iniziare con https://");
  try { await assertPublicUrl(url); } catch (e) { return err(400, e instanceof Error ? e.message : 'URL non raggiungibile'); }
  const events = (Array.isArray(b.events) ? b.events : []).filter((e: unknown): e is WebhookEvent => WEBHOOK_EVENTS.includes(e as WebhookEvent));
  if (!events.length) return err(400, `Indica almeno un evento: ${WEBHOOK_EVENTS.join(', ')}`);
  const list = readWebhooks();
  if (list.length >= MAX_WEBHOOKS) return err(409, `Massimo ${MAX_WEBHOOKS} webhook`);
  const hook: Webhook = {
    id: crypto.randomUUID(),
    url,
    events: [...new Set(events)] as WebhookEvent[],
    secret: `whsec_${crypto.randomBytes(24).toString('base64url')}`,
    active: b.active !== false,
    description: String(b.description || '').slice(0, 200),
    createdAt: new Date().toISOString(),
    createdBy: actor.label,
    lastDelivery: null,
    failures: 0,
  };
  writeWebhooks([...list, hook]);
  logActivity(actor.label, 'integrazioni', hook.id, `Webhook creato verso ${new URL(url).host} (${hook.events.join(', ')})`);
  return NextResponse.json({ success: true, webhook: publicWebhook(hook), secret: hook.secret }, { status: 201 });
}
