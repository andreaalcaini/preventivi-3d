import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

/**
 * Webhook in uscita: il gestionale avvisa sistemi esterni quando succede qualcosa.
 * Corpo JSON firmato con HMAC-SHA256: header X-P3D-Signature = "sha256=<hex>" calcolato sul corpo grezzo,
 * con X-P3D-Event, X-P3D-Delivery e X-P3D-Timestamp. Solo URL https pubblici.
 */

export const WEBHOOK_EVENTS = ['quote.created', 'quote.status_changed', 'quote.updated', 'quote.deleted', 'spool.low_stock', 'file.uploaded', 'payment.recorded'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface Webhook {
  id: string;
  url: string;
  events: WebhookEvent[];
  secret: string;
  active: boolean;
  description: string;
  createdAt: string;
  createdBy: string;
  lastDelivery: { at: string; event: string; status: number | null; error?: string } | null;
  failures: number;
}

export type PublicWebhook = Omit<Webhook, 'secret'> & { secretPreview: string };

const filePath = path.join(process.cwd(), 'data', 'webhooks.json');

export function readWebhooks(): Webhook[] {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* file danneggiato */ }
  return [];
}

export function writeWebhooks(list: Webhook[]) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(list, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

export function publicWebhook({ secret, ...rest }: Webhook): PublicWebhook {
  return { ...rest, secretPreview: `${secret.slice(0, 6)}…` };
}

export function sign(secret: string, body: string) {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** Invia subito un evento "ping" firmato e restituisce l'esito della consegna. */
export async function emitTestWebhook(id: string) {
  const hook = readWebhooks().find(h => h.id === id);
  if (!hook) return null;
  await deliver(hook, 'ping', { message: 'Prova di consegna da Preventivi 3D' });
  return readWebhooks().find(h => h.id === id)?.lastDelivery || null;
}

async function deliver(hook: Webhook, event: WebhookEvent | 'ping', data: unknown) {
  const { assertPublicUrl } = await import('@/lib/modelImport');
  const deliveryId = crypto.randomUUID();
  const body = JSON.stringify({ id: deliveryId, event, createdAt: new Date().toISOString(), data });
  let status: number | null = null;
  let error: string | undefined;
  try {
    await assertPublicUrl(hook.url);
    const res = await fetch(hook.url, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Preventivi3D-Webhook/1.0',
        'X-P3D-Event': event,
        'X-P3D-Delivery': deliveryId,
        'X-P3D-Timestamp': String(Math.floor(Date.now() / 1000)),
        'X-P3D-Signature': sign(hook.secret, body),
      },
      body,
      signal: AbortSignal.timeout(10000),
    });
    status = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (err) {
    error = err instanceof Error ? err.message : 'Consegna non riuscita';
  }
  const list = readWebhooks();
  const h = list.find(x => x.id === hook.id);
  if (h) {
    h.lastDelivery = { at: new Date().toISOString(), event, status, ...(error ? { error } : {}) };
    h.failures = error ? (h.failures || 0) + 1 : 0;
    // Dopo 20 errori consecutivi il webhook si disattiva da solo
    if (h.failures >= 20) h.active = false;
    writeWebhooks(list);
  }
}

/** Invia l'evento ai webhook attivi che lo hanno sottoscritto, senza bloccare la richiesta. */
export function emitWebhook(event: WebhookEvent, data: unknown) {
  let hooks: Webhook[] = [];
  try {
    hooks = readWebhooks().filter(h => h.active && h.events.includes(event));
  } catch {
    return;
  }
  for (const h of hooks) deliver(h, event, data).catch(() => {});
}
