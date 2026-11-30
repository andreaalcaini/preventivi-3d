import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { logActivity } from '@/lib/activity';
import { requestActor } from '@/lib/requestActor';
import { readClients, writeClients, attachClient } from '@/lib/clientsStore';
import { reconcileQuoteStock, restockQuote, archiveQuote } from '@/lib/quoteOps';
import { emitWebhook } from '@/lib/webhooks';
import type { QuoteRecord } from '@/lib/labData';

const dataDir = path.join(process.cwd(), 'data');
const filePath = path.join(dataDir, 'quotes.json');

type Quote = QuoteRecord;

const STATUS_LABEL: Record<string, string> = { richiesta: 'richiesta', in_attesa: 'in attesa', in_stampa: 'in stampa', pronto: 'pronto', saldato: 'saldato' };

/** Campi gestiti solo dal server: un salvataggio dall'interfaccia non può sovrascriverli. */
const SERVER_FIELDS = ['production', 'actual', 'deduction', 'payments', 'files', 'printLogs', 'createdAt', 'version', 'updatedAt'] as const;
/** Campi che cambiano il consumo di magazzino di un lavoro già scaricato. */
const STOCK_FIELDS = ['weight', 'purgeWeight', 'quantity', 'spoolId', 'extraBom'];
/** Campi che finiscono nello storico con valore precedente e nuovo. */
const TRACKED: Record<string, string> = {
  name: 'nome', clientName: 'cliente', material: 'materiale', spoolId: 'bobina', weight: 'peso', purgeWeight: 'spurgo',
  hours: 'ore', mins: 'minuti', quantity: 'quantità', pricingType: 'tariffa', discount: 'sconto', cadCost: 'costo CAD',
  urgencyCost: 'urgenza', prepMins: 'preparazione', postMins: 'post-produzione',
};

function ensureFileExists() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, JSON.stringify([]), 'utf-8');
}

function readCurrent(): Quote[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function GET() {
  try {
    ensureFileExists();
    readClients(); // collega ai clienti i lavori che non lo sono ancora
    return NextResponse.json(readCurrent());
  } catch {
    return NextResponse.json({ error: 'Errore lettura file preventivi' }, { status: 500 });
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * POST: salva l'elenco completo (calcolatore, Preventivi, Kanban).
 * Il server conserva i propri campi, collega i clienti, riallinea il magazzino dei lavori già scaricati,
 * aggiorna updatedAt/version e registra storico e webhook.
 */
export async function POST(request: NextRequest) {
  try {
    ensureFileExists();
    const incoming = await request.json();
    if (!Array.isArray(incoming)) return NextResponse.json({ error: 'Formato non valido' }, { status: 400 });

    const actor = requestActor(request);
    const who = actor?.label || 'gestionale';
    const stockActor = { user: actor?.user, apiKey: actor?.apiKey };
    const current = readCurrent();
    const byId = new Map(current.map(q => [String(q.id), q]));
    const clients = readClients();
    let clientsChanged = false;
    const now = new Date().toISOString();

    const merged: Quote[] = incoming.map((q: Quote) => {
      const prev = byId.get(String(q.id));
      const out: Quote = { ...q };
      if (prev) for (const f of SERVER_FIELDS) if (prev[f] !== undefined) out[f] = prev[f];
      if (attachClient(out, clients).created) clientsChanged = true;

      if (!prev) {
        out.createdAt = now;
        out.updatedAt = now;
        out.version = 1;
        return out;
      }
      const changedKeys = Object.keys({ ...prev, ...out }).filter(k => !SERVER_FIELDS.includes(k as never) && !same(prev[k], out[k]));
      if (changedKeys.length) {
        out.updatedAt = now;
        out.version = (Number(prev.version) || 1) + 1;
        // Lavoro già scaricato e consumo cambiato: scarica o reintegra la differenza
        if (prev.inventoryDeducted && out.inventoryDeducted && STOCK_FIELDS.some(k => changedKeys.includes(k))) {
          const changes = reconcileQuoteStock(out, stockActor);
          if (changes.length) logActivity(who, 'magazzino', String(out.id), `"${out.name}": magazzino riallineato (${changes.map(c => ('deltaGrams' in c ? `${c.deltaGrams > 0 ? '+' : ''}${c.deltaGrams} g` : `${c.deltaQty > 0 ? '+' : ''}${c.deltaQty} pz`)).join(', ')})`);
        }
      }
      return out;
    });

    if (clientsChanged) writeClients(clients);
    fs.writeFileSync(filePath, JSON.stringify(merged, null, 2), 'utf-8');

    const nextIds = new Set(merged.map(q => String(q.id)));
    for (const q of merged) {
      const prev = byId.get(String(q.id));
      if (!prev) {
        logActivity(who, 'lavori', String(q.id), `Nuovo lavoro "${q.name}"`);
        emitWebhook('quote.created', { quote: q });
        continue;
      }
      const prevStatus = prev.status || 'in_attesa';
      const nextStatus = q.status || 'in_attesa';
      if (prevStatus !== nextStatus) {
        logActivity(who, 'lavori', String(q.id), `"${q.name}": ${STATUS_LABEL[prevStatus] || prevStatus} → ${STATUS_LABEL[nextStatus] || nextStatus}`);
        emitWebhook('quote.status_changed', { id: q.id, name: q.name, from: prevStatus, to: nextStatus });
      }
      const p0 = Number(prev.totalCalculated) || 0, p1 = Number(q.totalCalculated) || 0;
      if (Math.abs(p0 - p1) >= 0.01) logActivity(who, 'lavori', String(q.id), `"${q.name}": prezzo €${p0.toFixed(2)} → €${p1.toFixed(2)}`);
      const fields = Object.keys(TRACKED).filter(k => !same(prev[k], q[k]));
      if (fields.length) logActivity(who, 'lavori', String(q.id), `"${q.name}": ${fields.map(k => `${TRACKED[k]} ${String(prev[k] ?? '–')} → ${String(q[k] ?? '–')}`).join(', ')}`);
      if (q.version !== prev.version && prevStatus === nextStatus) emitWebhook('quote.updated', { id: q.id, name: q.name, changed: fields });
    }
    for (const prev of current) {
      if (!nextIds.has(String(prev.id))) {
        // Eliminato dall'interfaccia: reintegra il magazzino se era già scaricato e conserva una copia in archivio
        const changes = restockQuote(prev, stockActor);
        archiveQuote(prev, who, 'Eliminato dal gestionale');
        logActivity(who, 'lavori', String(prev.id), `Eliminato "${prev.name}"${changes.length ? ' (magazzino reintegrato)' : ''}`);
        emitWebhook('quote.deleted', { id: prev.id, name: prev.name });
      }
    }
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Errore salvataggio file preventivi' }, { status: 500 });
  }
}
