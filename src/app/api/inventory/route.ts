import { NextRequest, NextResponse } from 'next/server';
import { activeInventory, saveInventoryFromUi, type InventoryFile } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { logActivity } from '@/lib/activity';

/** Magazzino per la pagina Magazzino (senza le voci archiviate). */
export async function GET() {
  try {
    return NextResponse.json(activeInventory());
  } catch {
    return NextResponse.json({ error: 'Errore lettura file inventario' }, { status: 500 });
  }
}

/** Salvataggio dalla pagina Magazzino: le differenze diventano movimenti, le voci rimosse vengono archiviate. */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as InventoryFile;
    if (!body || !Array.isArray(body.spools) || !Array.isArray(body.hardware)) {
      return NextResponse.json({ error: 'Formato non valido' }, { status: 400 });
    }
    const actor = requestActor(request);
    saveInventoryFromUi(body, { user: actor?.user, apiKey: actor?.apiKey });
    logActivity(actor?.label || 'gestionale', 'magazzino', '', `Magazzino aggiornato (${body.spools.length} bobine, ${body.hardware.length} componenti)`);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Errore salvataggio file inventario' }, { status: 500 });
  }
}
