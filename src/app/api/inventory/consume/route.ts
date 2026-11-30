import { NextRequest, NextResponse } from 'next/server';
import { readQuotes, writeQuotes } from '@/lib/labData';
import { readInventoryFile, writeInventoryFile, adjustSpool, adjustHardware, matchHardware } from '@/lib/inventoryStore';
import { deductForQuote, touchQuote } from '@/lib/quoteOps';
import { requestActor } from '@/lib/requestActor';

/**
 * Scarico dal magazzino. Con quoteId (pagina Preventivi) scarica il lavoro una sola volta e ne registra il consumo,
 * così le modifiche successive possono reintegrare o scaricare la differenza. Senza quoteId: scarico libero.
 */
export async function POST(request: NextRequest) {
  try {
    const { quoteId, spoolId, gramsUsed, bomItems } = await request.json();
    const actor = requestActor(request);
    const who = { user: actor?.user, apiKey: actor?.apiKey };

    if (quoteId) {
      const quotes = readQuotes();
      const q = quotes.find(x => String(x.id) === String(quoteId));
      if (!q) return NextResponse.json({ error: 'Lavoro non trovato' }, { status: 404 });
      const changes = deductForQuote(q, who);
      touchQuote(q);
      writeQuotes(quotes);
      return NextResponse.json({ success: true, inventory: changes });
    }

    const inv = readInventoryFile();
    if (spoolId && typeof gramsUsed === 'number' && gramsUsed > 0) {
      adjustSpool(String(spoolId), -gramsUsed, { type: 'scarico_lavoro', note: 'Scarico manuale', ...who }, inv);
    }
    for (const b of Array.isArray(bomItems) ? bomItems : []) {
      const hw = matchHardware(b, inv.hardware);
      if (hw) adjustHardware(hw.id, -(Number(b.qty) || 1), { type: 'scarico_lavoro', note: 'Scarico manuale distinta', ...who }, inv);
    }
    writeInventoryFile(inv);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Errore durante lo scarico dal magazzino' }, { status: 500 });
  }
}
